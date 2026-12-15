import { useEffect, useState } from "react";
import { Building2, Save } from "lucide-react";
import { api } from "../../api";
import { formatMoney } from "../../domain/orders";
import { usePagedRecords } from "../../hooks/usePagedRecords";
import { useResource } from "../../hooks/useResource";
import { Button, Card, DataTable, Field, Notice, PageHeader, Pagination, Skeleton } from "../../ui/Kit";

const columns = [{ key: "branchName", title: "Branch" }, { key: "branchAddress", title: "Address" }, { key: "contactNumber", title: "Contact" }];

export default function Operations() {
  const [branchSearch, setBranchSearch] = useState("");
  const branches = usePagedRecords("/admins/branches/page", { search: branchSearch, sort: "name" });
  const pager = branches.data?.pagination;
  const price = useResource("/admins/price");
  const [address, setAddress] = useState("");
  const [search, setSearch] = useState("");
  const [matches, setMatches] = useState(null);
  const [branchFeedback, setBranchFeedback] = useState(null);
  const [priceFeedback, setPriceFeedback] = useState(null);
  const [branchBusy, setBranchBusy] = useState(false);
  const [priceBusy, setPriceBusy] = useState(false);

  useEffect(() => {
    const input = search.trim();
    if (input.length < 3) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await api(`/maps/get-suggestions?input=${encodeURIComponent(input)}`, { signal: controller.signal });
        if (!controller.signal.aborted) setMatches({ input, data });
      } catch {
        if (!controller.signal.aborted) setMatches({ input, error: true });
      }
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [search]);

  async function addBranch(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setBranchBusy(true);
    setBranchFeedback(null);
    try {
      const { branch } = await api("/admins/branches", { method: "POST", body: Object.fromEntries(new FormData(form)) });
      setBranchFeedback({ success: `${branch.branchName} was added.` });
      setAddress("");
      setSearch("");
      form.reset();
      branches.refresh();
    } catch (error) {
      setBranchFeedback({ error });
    } finally {
      setBranchBusy(false);
    }
  }

  async function updatePrice(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setPriceBusy(true);
    setPriceFeedback(null);
    try {
      const { price: updated } = await api("/admins/setPrice", { method: "POST", body: Object.fromEntries(new FormData(form)) });
      setPriceFeedback({ success: `Price updated to ${formatMoney(updated)}.` });
      form.reset();
      price.refresh();
    } catch (error) {
      setPriceFeedback({ error });
    } finally {
      setPriceBusy(false);
    }
  }

  const suggestions = matches?.input === search.trim() ? matches : null;
  return <><PageHeader title="Branches & pricing" description="Manage delivery coverage and the current cylinder price." />
    <div className="dashboard-grid">
      <Card title="Cylinder price" description="The published price is applied to new bookings.">
        {price.error && <Notice action={<Button variant="text" onClick={price.refresh}>Retry</Button>}>{price.error.message}</Notice>}
        {price.loading ? <Skeleton lines={1} /> : <div className="price-display">{formatMoney(price.data?.price)}</div>}
        <form className="form-stack" onSubmit={updatePrice}><Field label="New cylinder price (INR)" name="price" type="number" step="0.01" min="1" required />
          <Notice tone={priceFeedback?.success ? "success" : "error"}>{priceFeedback?.success || priceFeedback?.error?.message}</Notice>
          <Button type="submit" busy={priceBusy}><Save size={18} /> Update price</Button>
        </form>
      </Card>
      <Card title="Add a branch" description="Customers are matched to a branch based on their delivery address.">
        <form className="form-stack" onSubmit={addBranch}>
          <Field label="Branch name" name="branchName" required error={branchFeedback?.error?.fields?.branchName} />
          <div className="autocomplete">
            <Field label="Branch address" value={address} name="branchAddress" onChange={(event) => { setAddress(event.target.value); setSearch(event.target.value); }}
              autoComplete="off" required error={branchFeedback?.error?.fields?.branchAddress} />
            {suggestions?.data?.length > 0 && <ul className="suggestions" aria-label="Suggested addresses">{suggestions.data.map((item) => <li key={item}><button type="button" onClick={() => { setAddress(item); setSearch(""); }}>{item}</button></li>)}</ul>}
            {suggestions?.error && <small className="muted">Address suggestions are unavailable. Enter the full address manually.</small>}
          </div>
          <Field label="Contact number" name="contactNumber" type="tel" required error={branchFeedback?.error?.fields?.contactNumber} />
          <Notice tone={branchFeedback?.success ? "success" : "error"}>{branchFeedback?.success || branchFeedback?.error?.message}</Notice>
          <Button type="submit" busy={branchBusy}><Building2 size={18} /> Create branch</Button>
        </form>
      </Card>
    </div>
    <Card title="Delivery branches"><div className="filter-bar"><Field label="Search delivery branches" type="search" value={branchSearch} onChange={(event) => setBranchSearch(event.target.value)} /></div>{branches.error && <Notice action={<Button variant="text" onClick={branches.refresh}>Retry</Button>}>{branches.error.message}</Notice>}
      {branches.loading ? <Skeleton /> : <DataTable columns={columns} rows={branches.data?.records ?? []} label="Delivery branches" pageSize={50} empty="No matching delivery branches" />}
      {pager?.pages > 1 && <Pagination page={pager.page} pageCount={pager.pages} setPage={branches.setPage} total={pager.total} pageSize={pager.pageSize} />}
    </Card>
  </>;
}
