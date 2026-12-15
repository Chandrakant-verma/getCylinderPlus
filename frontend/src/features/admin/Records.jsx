import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { formatDate, formatMoney, orderId, personName, statuses } from "../../domain/orders";
import DeliveryTimeline from "../DeliveryTimeline";
import { useDeliveryHistory } from "../customer/useCustomerOrders";
import { usePagedRecords } from "../../hooks/usePagedRecords";
import { StatusBadge } from "../DeliveryTimeline";
import { useResource } from "../../hooks/useResource";
import { ActionLink, Badge, Button, Card, DataTable, Dialog, Field, Notice, PageHeader, Pagination, Select, Skeleton } from "../../ui/Kit";

const configuration = {
  orders: { title: "Orders", description: "Review bookings, delivery status and payment records.", search: "Order, customer or address" },
  users: { title: "Customers", description: "Browse registered customers and their branch assignments.", search: "Name, email or phone number" },
  captains: { title: "Captains", description: "Review captain accounts, branches and availability.", search: "Name, email or phone number" },
};

export default function Records({ kind }) {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [branch, setBranch] = useState("");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [sort, setSort] = useState("newest");
  const [selected, setSelected] = useState(null);
  const [payment, setPayment] = useState("");
  const isOrder = kind === "orders";
  const status = params.get("status") || "";
  const { data, error, loading, refresh, page, setPage } = usePagedRecords(`/admins/${kind}/page`, { search, branch, status, payment, from, through, sort });
  const branches = useResource("/admins/branches");
  const pager = data?.pagination;
  const detailId = isOrder ? params.get("order") || selected?._id : null;
  const details = useDeliveryHistory("admins", detailId);
  const record = details.data?.order ?? selected;

  const columns = isOrder ? [
    { key: "order", title: "Order", render: (row) => <Button variant="text" className="table-link" onClick={() => setSelected(row)}>{orderId(row)}</Button> },
    { key: "customer", title: "Customer", render: (row) => personName(row.user) },
    { key: "date", title: "Booked", render: (row) => formatDate(row.createdAt) },
    { key: "amount", title: "Amount", render: (row) => formatMoney(row.totalAmount) },
    { key: "status", title: "Status", render: (row) => <StatusBadge order={row} /> },
  ] : [
    { key: "name", title: "Name", render: (row) => <Button variant="text" className="table-link" onClick={() => setSelected(row)}>{personName(row)}</Button> },
    { key: "email", title: "Email" }, { key: "contactNumber", title: "Phone" },
    ...(kind === "captains" ? [{ key: "availability", title: "Availability", render: (row) => row.acceptingDeliveries === false ? <Badge>Paused</Badge> : <Badge tone="success">Accepting</Badge> }] : []),
  ];
  columns.push({ key: "branch", title: "Branch", render: (row) => row.branch?.branchName || "—" });
  const meta = configuration[kind];

  return <><PageHeader title={meta.title} description={meta.description} />
    <Card title={meta.title} description={pager ? `${pager.total} matching records` : undefined}>
      <div className="filter-bar">
        <Field label={`Search ${meta.title.toLowerCase()}`} placeholder={meta.search} type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Select label="Branch" value={branch} onChange={(event) => setBranch(event.target.value)} options={[{ value: "", label: "All branches" }, ...(branches.data?.branches ?? []).map(({ _id, branchName }) => ({ value: _id, label: branchName }))]} />
        <Select label="Sort by" value={sort} onChange={(event) => setSort(event.target.value)} options={[
          { value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "name", label: "Name A–Z" },
        ]} />
        {isOrder && <>
          <Select label="Delivery status" value={status} onChange={(event) => setParams(event.target.value ? { status: event.target.value } : {}, { replace: true })}
            options={[{ value: "", label: "All statuses" }, { value: "awaiting-handover", label: "Awaiting handover" }, ...Object.entries(statuses).map(([value, item]) => ({ value, label: item.label }))]} />
          <Select label="Payment status" value={payment} onChange={(event) => setPayment(event.target.value)} options={[{ value: "", label: "All payment statuses" }, { value: "pending", label: "Unpaid" }, { value: "paid", label: "Paid" }]} />
          <Field label="Booked from" type="date" value={from} max={through || undefined} onChange={(event) => setFrom(event.target.value)} />
          <Field label="Booked through" type="date" value={through} min={from || undefined} onChange={(event) => setThrough(event.target.value)} />
        </>}
      </div>
      {error && <Notice action={<Button variant="text" onClick={refresh}>Retry</Button>}>{error.message}</Notice>}
      {loading ? <Skeleton /> : <DataTable rows={data?.records ?? []} columns={columns} label={meta.title} pageSize={50} />}
      {pager?.pages > 1 && <Pagination page={page} pageCount={pager.pages} setPage={setPage} total={pager.total} pageSize={pager.pageSize} />}
    </Card>
    <Dialog open={Boolean(detailId || selected)} onClose={() => { setSelected(null); if (params.has("order")) { const updated = new URLSearchParams(params); updated.delete("order"); setParams(updated, { replace: true }); } }} title={record ? isOrder ? `Order ${orderId(record)}` : personName(record) : "Record details"}>
      {details.error && <Notice>{details.error.message}</Notice>}
      {details.loading && !record && <Skeleton />}
      {record && <dl className="info-list">
        <div><dt>Branch</dt><dd>{record.branch?.branchName ?? selected?.branch?.branchName ?? "—"}</dd></div>
        <div><dt>Address</dt><dd>{(isOrder ? record.shippingAddress : record.address) ?? "—"}</dd></div>
        <div><dt>{isOrder ? "Booked" : "Registered"}</dt><dd>{formatDate(record.createdAt)}</dd></div>
        {isOrder ? <><div><dt>Delivery status</dt><dd><StatusBadge order={record} /></dd></div><div><dt>Payment status</dt><dd>{record.paymentStatus || "—"}</dd></div>
          <div><dt>Order amount</dt><dd>{formatMoney(record.totalAmount)}</dd></div>
          <div><dt>Order ID</dt><dd>{record._id}</dd></div></> : <><div><dt>Email</dt><dd>{record.email}</dd></div><div><dt>Phone</dt><dd>{record.contactNumber}</dd></div></>}
      </dl>}
      {isOrder && record?.paymentStatus === "paid" && record.paidAt && <ActionLink variant="secondary" to={`/admins/orders/${record._id}/receipt`}>View payment receipt</ActionLink>}
      {isOrder && details.data?.order && <DeliveryTimeline order={details.data.order} portal="admins" history={details.data} />}
    </Dialog>
  </>;
}
