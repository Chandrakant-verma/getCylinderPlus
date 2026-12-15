import { lazy, Suspense, useState } from "react";
import { ArrowUpRight, CalendarDays, CircleCheck, CircleX, Clock3, Package, Truck, Wallet } from "lucide-react";
import { reasonLabel } from "../domain/delivery";
import { formatMoney, personName } from "../domain/orders";
import { chartMetrics } from "../features/admin/metrics";
import { useResource } from "../hooks/useResource";
import { ActionLink, Button, Card, DataTable, Field, Metric, Notice, PageHeader, Skeleton } from "../ui/Kit";

const Charts = lazy(() => import("../features/admin/Charts"));
const branchColumns = [
  { key: "name", title: "Branch" }, { key: "orders", title: "Orders" }, { key: "delivered", title: "Delivered" },
  { key: "cancelled", title: "Cancelled" }, { key: "revenue", title: "Paid revenue", render: (row) => formatMoney(row.revenue) },
  { key: "duration", title: "Avg. fulfillment", render: (row) => row.avgFulfillmentMinutes == null ? "—" : `${row.avgFulfillmentMinutes.toFixed(1)} min (${row.fulfillmentSamples})` },
];

function OperationalMetrics({ data }) {
  const { durations, cancellationReasons, cancellationRate, captains } = data;
  const metrics = [
    ["Booking to assignment", durations.avgBookingToAssignment, durations.assignmentSamples],
    ["Assignment to completion", durations.avgAssignmentToDelivery, durations.deliverySamples],
    ["Total fulfillment", durations.avgFulfillment, durations.fulfillmentSamples],
    ["Delivery start to completion", durations.avgTravel, durations.travelSamples],
  ];
  return <div className="dashboard-grid">
    <Card title="Fulfillment times" description="Averages reflect orders with both timestamps recorded."><dl className="info-list">{metrics.map(([label, value, samples]) => <div key={label}>
      <dt>{label}</dt><dd>{value == null ? "Time not recorded" : `${value.toFixed(1)} min · ${samples} records`}</dd>
    </div>)}</dl></Card>
    <Card title="Cancellations & ratings"><dl className="info-list">
      <div><dt>Cancellation rate</dt><dd>{cancellationRate == null ? "—" : `${(cancellationRate * 100).toFixed(1)}%`}</dd></div>
      {cancellationReasons.map((item) => <div key={item._id}><dt>{reasonLabel(item._id)}</dt><dd>{item.count}</dd></div>)}
      <div><dt>Customer ratings</dt><dd>{durations.ratingCount ? `${durations.ratingAverage.toFixed(1)} / 5 · ${durations.ratingCount} ratings` : "No ratings in this range"}</dd></div>
    </dl></Card>
    <Card title="Captain completion" description="Delivered orders as a share of delivered or cancelled assignments.">
      <DataTable label="Captain completion" rows={captains} empty="No closed captain assignments in this range" columns={[
        { key: "captain", title: "Captain", render: (row) => personName(row) },
        { key: "closedAssignments", title: "Closed" },
        { key: "completion", title: "Completion", render: (row) => `${(row.completionRate * 100).toFixed(1)}%` },
      ]} />
    </Card>
  </div>;
}

export default function AdminHome() {
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const validRange = !from || !through || from <= through;
  const params = new URLSearchParams(Object.entries({ from, through }).filter(([, value]) => value));
  const { data, error, loading, refresh } = useResource(validRange ? `/admins/dashboard?${params}` : null);
  const metrics = data ? chartMetrics(data) : null;
  const counts = metrics?.counts ?? {};
  const value = (amount) => metrics && validRange ? amount : "—";

  return <><PageHeader eyebrow="Operations overview" title="Business dashboard" description="Monitor orders, fulfillment and revenue across your branches.">
    <ActionLink variant="secondary" to="/admins/analyze">Intelligence <ArrowUpRight size={17} /></ActionLink>
  </PageHeader>
  <div className="dashboard-filters card"><div className="filter-title"><CalendarDays size={18} /><div><strong>Date range</strong><small className="muted">Bookings by order date. Revenue by payment date.</small></div></div>
    <Field label="From" type="date" value={from} max={through || undefined} onChange={(event) => setFrom(event.target.value)} />
    <Field label="Through" type="date" value={through} min={from || undefined} onChange={(event) => setThrough(event.target.value)} />
    {(from || through) && <Button variant="text" onClick={() => { setFrom(""); setThrough(""); }}>Clear filters</Button>}
  </div>
  {!validRange && <Notice>The start date must be on or before the end date.</Notice>}
  {error && <Notice action={<Button variant="text" onClick={refresh}>Retry</Button>}>{error.message}</Notice>}
  <div className="metrics-grid admin-metrics">
    <Metric label="Total orders" value={value(metrics?.total)} icon={Package} />
    <Metric label="Paid revenue" value={value(formatMoney(metrics?.paid))} icon={Wallet} />
    <Metric label="Delivered" value={value(counts.delivered ?? 0)} icon={CircleCheck} />
    <Metric label="Cancelled" value={value(counts.cancelled ?? 0)} icon={CircleX} />
    <Metric label="Pending" value={value(counts.pending ?? 0)} icon={Clock3} />
    <Metric label="Active deliveries" value={value((counts.active ?? 0) + (counts.reached ?? 0))} icon={Truck} note="Assigned or awaiting payment" />
  </div>
  {loading ? <Card><Skeleton label="Loading analytics" /></Card> : metrics && <>
    <Suspense fallback={<Card><Skeleton label="Loading charts" /></Card>}><Charts metrics={metrics} /></Suspense>
    <Card title="Branch performance" description="Bookings and paid revenue within the selected dates." action={<ActionLink variant="text" to="/admins/branches">Manage branches <ArrowUpRight size={16} /></ActionLink>}>
      <DataTable columns={branchColumns} rows={metrics.branches} label="Branch performance" empty="No branch activity in this range" />
    </Card>
    <OperationalMetrics data={data} />
  </>}
  </>;
}
