import { useState } from "react";
import { formatInstant, milestones, reasonLabel } from "../../domain/delivery";
import { orderId } from "../../domain/orders";
import { usePagedRecords } from "../../hooks/usePagedRecords";
import { ActionLink, Card, DataTable, Field, Notice, PageHeader, Pagination, Skeleton } from "../../ui/Kit";

const columns = [
  { key: "at", title: "Recorded (IST)", render: (row) => formatInstant(row.at) },
  { key: "type", title: "Action", render: (row) => milestones[row.type] || row.type.toLowerCase().replaceAll("_", " ") },
  { key: "actorRole", title: "Actor role" },
  { key: "entity", title: "Record", render: (row) => row.entity === "order" ? <ActionLink variant="text" to={`/admins/ordersList?order=${row.entityId}`}>{orderId({ _id: row.entityId })}</ActionLink> : "Cylinder price" },
  { key: "notes", title: "Detail", render: (row) => row.reason ? reasonLabel(row.reason) : row.price ? `INR ${row.previousPrice ?? "—"} to ${row.price}` : row.previousStatus ? milestones[row.previousStatus] : "—" },
];

export default function AuditHistory() {
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const { data, error, loading, page, setPage } = usePagedRecords("/admins/audit", { from, through });
  const pager = data?.pagination;

  return <>
    <PageHeader title="Audit history" description="Recorded delivery transitions, payment events and cylinder price changes." />
    <Card title="Operational events"><div className="filter-bar">
      <Field label="From" type="date" value={from} onChange={(event) => setFrom(event.target.value)} max={through || undefined} />
      <Field label="Through" type="date" value={through} onChange={(event) => setThrough(event.target.value)} min={from || undefined} />
    </div>
    {error && <Notice>{error.message}</Notice>}
    {loading ? <Skeleton /> : <DataTable label="Audit history" columns={columns} rows={data?.records ?? []} pageSize={50} empty="No recorded events" />}
    {pager?.pages > 1 && <Pagination page={page} pageCount={pager.pages} setPage={setPage} total={pager.total} pageSize={pager.pageSize} />}
    </Card>
  </>;
}
