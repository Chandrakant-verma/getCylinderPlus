import { useState } from "react";
import { Boxes, ClipboardList, PackageCheck } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { useResource } from "../../hooks/useResource";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { Badge, Button, Card, DataTable, Empty, Field, Metric, Notice, PageHeader, Select, Skeleton } from "../../ui/Kit";
import { formatInstant } from "../../domain/delivery";
import "./inventory.css";

const endpoint = "/admins/inventory";
const kind = {
  opening: "Opening stock", receipt: "Stock received", correction: "Stock correction", reconcile: "Reconcile count",
  return: "Physical return", enable: "Enable enforcement", disable: "Disable enforcement", settings: "Update limits",
  dispatch: "Physical dispatch", release: "Reservation released", reservation: "Stock reserved",
};
function status({ initialized, enabled, low }) {
  if (!initialized) return <Badge>Opening balance needed</Badge>;
  if (!enabled) return <Badge>Monitoring only</Badge>;
  return <><Badge tone="success">Enforced</Badge>{low && <Badge tone="warning">Low stock</Badge>}</>;
}
const columns = [
  { key: "physical", title: "Physical", render: (row) => row.balance?.physical ?? "—" },
  { key: "reserved", title: "Reserved", render: (row) => row.balance?.reserved ?? "—" },
  { key: "available", title: "Available", render: (row) => row.balance?.available ?? "—" },
];

function Adjustment({ branch, refresh }) {
  const initial = branch.initialized ? "receipt" : "opening";
  const [type, setType] = useState(initial);
  const [state, update] = useState({ busy: false });
  const [request, setRequest] = useState(null);
  const amount = ["opening", "receipt", "correction", "reconcile", "return"].includes(type);
  const limits = ["opening", "settings", "reconcile"].includes(type);
  const options = (branch.initialized
    ? ["receipt", "correction", "reconcile", "return", "settings", branch.enabled ? "disable" : "enable"] : ["opening"])
    .map((value) => ({ value, label: kind[value] }));

  async function save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const input = { type, reason: String(fields.get("reason")).trim() };
    if (amount) input.quantity = Number(fields.get("quantity"));
    if (type === "return") input.order = fields.get("order");
    if (limits && fields.get("threshold") !== "") input.threshold = Number(fields.get("threshold"));
    if (limits && fields.get("capacity") !== "") input.capacity = Number(fields.get("capacity"));
    if (limits && fields.get("clearCapacity")) input.capacity = null;
    const fingerprint = JSON.stringify(input);
    const requestKey = request?.fingerprint === fingerprint ? request.id : crypto.randomUUID();
    setRequest({ fingerprint, id: requestKey });
    update({ busy: true });
    try {
      await api(`${endpoint}/${branch.id}/movements`, { method: "POST", body: { ...input, requestKey } });
      update({ success: "Inventory record saved." });
      setRequest(null);
      form.reset();
      refresh();
    } catch (error) { update({ error: error.message }); }
  }

  return <Card title="Record stock movement" description="Use a physical count for opening and reconciliation. Enter a signed quantity for corrections.">
    <form className="form-stack" onSubmit={save}>
      <Select label="Movement type" name="type" options={options} value={options.some(({ value }) => type === value) ? type : initial}
        onChange={(event) => { setType(event.target.value); update({}); }} />
      {amount && <Field key={type} name="quantity" label={type === "return" ? "Returned cylinders" : "Quantity"} type="number" required step={1}
        min={type === "correction" ? -1000000 : type === "receipt" || type === "return" ? 1 : 0} max={type === "return" ? 1 : 1000000}
        defaultValue={type === "return" ? 1 : undefined} readOnly={type === "return"} />}
      {type === "return" && <Field name="order" label="Cancelled order ID" hint="Copy the full ID from order details." required maxLength={24} pattern="[0-9a-fA-F]{24}" />}
      {limits && <><Field name="threshold" label="Low-stock threshold" type="number" min={0} max={1000000} defaultValue={branch.threshold ?? 0} />
        <Field name="capacity" label="Optional stock capacity" type="number" min={1} max={1000000} defaultValue={branch.capacity ?? ""} />
        {branch.capacity != null && <label><input type="checkbox" name="clearCapacity" /> Clear the configured capacity</label>}
      </>}
      <Field name="reason" label="Reason or count reference" minLength={4} maxLength={240} required />
      <Notice>{state.error}</Notice><Notice tone="success">{state.success}</Notice>
      <div><Button type="submit" busy={state.busy}>{type === "enable" ? "Confirm and enable inventory" : "Save stock movement"}</Button></div>
    </form>
  </Card>;
}

function BranchInventory({ branch, refresh }) {
  const [cursor, setCursor] = useState("");
  const search = cursor ? `?before=${encodeURIComponent(cursor)}` : "";
  const movements = useResource(`${endpoint}/${branch.id}/movements${search}`);
  return <div className="inventory-detail">
    <Card title={branch.name} action={status(branch)}>
      {branch.initialized ? <div className="inventory-kpis">
        <Metric icon={Boxes} label="Physical cylinders" value={branch.balance.physical} />
        <Metric icon={ClipboardList} label="Reserved cylinders" value={branch.balance.reserved} />
        <Metric icon={PackageCheck} label="Available cylinders" value={branch.balance.available} />
      </div> : <Empty icon={Boxes} title="This branch has no opening count">Bookings continue while your team verifies and records stock.</Empty>}
      {branch.initialized && <p className="muted card-actions">Low-stock threshold {branch.threshold} · {branch.capacity ? `Capacity ${branch.capacity} · ` : ""}Reconciled {formatInstant(branch.reconciledAt)}</p>}
    </Card>
    <div className="dashboard-grid">
      <Adjustment key={`${branch.id}:${branch.initialized}:${branch.enabled}`} branch={branch} refresh={() => { refresh(); setCursor(""); movements.refresh(); }} />
      <Card title="Movement ledger">
        {movements.loading && <Skeleton label="Loading stock movements" />}
        <Notice>{movements.error?.message}</Notice>
        {!movements.loading && <DataTable rows={movements.data?.movements ?? []} label="Stock movements" empty="No stock movements recorded" pageSize={20} columns={[
          { key: "type", title: "Movement", render: (row) => <div className="inventory-movement">
            <strong>{kind[row.type] || row.type}</strong>
            <small className="muted">{formatInstant(row.at)}</small>
            {(row.reason || row.order) && <span>{row.reason || `Order #${row.order.slice(-7).toUpperCase()}`}</span>}
          </div> },
          { key: "quantity", title: "Quantity" }, { key: "balance", title: "Available after", render: (row) => row.after.available },

        ]} />}
        {(cursor || movements.data?.next) && <div className="actions card-actions">
          <Button variant="text" disabled={!cursor} onClick={() => setCursor("")}>Latest movements</Button>
          <Button variant="text" disabled={!movements.data?.next} onClick={() => setCursor(movements.data.next)}>Older movements</Button>
        </div>}
      </Card>
    </div>
  </div>;
}

export default function Inventory() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const typed = useDebouncedValue(search);
  const rows = useResource(`${endpoint}?${new URLSearchParams({ page, search: typed })}`, { interval: 15000 });
  const requested = params.get("branch");
  const branchId = /^[a-f0-9]{24}$/iu.test(requested ?? "") ? requested.toLowerCase() : null;
  const listed = branchId ? rows.data?.branches.find(({ id }) => id === branchId) : rows.data?.branches[0];
  const linked = useResource(branchId && rows.data && !listed ? `${endpoint}/${branchId}` : null, { interval: 15000 });
  const selected = listed ?? linked.data;
  const columnsWithActions = [{ key: "name", title: "Branch", render: (row) =>
    <div className="inventory-branch">
      <Button variant="text" onClick={() => setParams({ branch: row.id })}
        aria-label={`Manage ${row.name}`} aria-pressed={selected?.id === row.id}>{row.name}</Button>
      {status(row)}
    </div> }, ...columns];
  return <>
    <PageHeader title="Branch inventory" description="Review sellable stock and record stock changes for your branches." />
    <Card title="Branch balances">
      <Field label="Search inventory branches" type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
      <Notice>{rows.error?.message}</Notice>
      {rows.loading ? <Skeleton label="Loading inventory" /> : <DataTable label="Branch inventory" columns={columnsWithActions} rows={rows.data?.branches ?? []} empty="No matching branches" pageSize={20} />}
      {(page > 1 || rows.data?.hasMore) && <div className="actions card-actions">
        <Button variant="text" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous branches</Button>
        <Button variant="text" disabled={!rows.data?.hasMore} onClick={() => setPage(page + 1)}>Next branches</Button>
      </div>}
    </Card>
    <Notice>{linked.error?.message}</Notice>
    {linked.loading && <Skeleton label="Loading selected branch" />}
    {selected && <BranchInventory key={selected.id} branch={selected} refresh={() => { rows.refresh(); linked.refresh(); }} />}
  </>;
}
