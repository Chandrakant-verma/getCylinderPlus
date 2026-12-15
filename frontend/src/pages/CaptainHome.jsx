import { useContext, useState } from "react";
import { ArrowRight, ClipboardList, MapPin, PackageCheck, Truck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { CaptainDataContext, SocketContext } from "../contexts/contexts";
import { formatDate, formatMoney, orderId, orderStatus } from "../domain/orders";
import { milestoneFor } from "../domain/delivery";
import { StatusBadge } from "../features/DeliveryTimeline";
import { orderColumns } from "../features/customer/orderColumns.jsx";
import { usePagedRecords } from "../hooks/usePagedRecords";
import { useResource } from "../hooks/useResource";
import { ActionLink, Badge, Button, Card, DataTable, Empty, Metric, Notice, PageHeader, Pagination, Skeleton } from "../ui/Kit";

const completedColumns = [...orderColumns,
  { key: "paid", title: "Payment confirmed", render: (order) => formatDate(order.paidAt) },
  { key: "duration", title: "Start to completion", render: (order) => {
    const minutes = (new Date(order.deliveredAt || order.paidAt) - new Date(order.startedAt)) / 60000;
    return order.startedAt && Number.isFinite(minutes) && minutes >= 0 ? `${Math.ceil(minutes)} min` : "Time not recorded";
  } },
];

const events = ["delivery:updated", "order_made", "payment_completed"];

function QueuePager({ lane, setPage }) {
  const pager = lane?.pagination;
  return pager?.pages > 1 ? <Pagination page={pager.page} pageCount={pager.pages} total={pager.total} pageSize={pager.pageSize} setPage={setPage} /> : null;
}

function DeliveryCard({ order, onClaim, busy, canClaim }) {
  const status = orderStatus(order);
  return <article className="delivery-card">
    <div className="delivery-card-top"><strong>{orderId(order)}</strong><StatusBadge order={order} /></div>
    <p className="address-inline"><MapPin size={18} />{order.shippingAddress}</p>
    <div className="delivery-card-bottom"><strong>{formatMoney(order.totalAmount)}</strong>
      {status === "reached" ? <ActionLink to={`/captains/waiting-payment?order=${order._id}`} variant="secondary">Check payment</ActionLink>
        : status === "active" ? <ActionLink to={`/captains/live-track?order=${order._id}`}>{milestoneFor(order) === "CAPTAIN_ASSIGNED" ? "Open assigned delivery" : "Resume delivery"} <ArrowRight size={17} /></ActionLink>
        : <Button busy={busy} disabled={!canClaim} onClick={() => onClaim(order._id)}>Accept delivery <ArrowRight size={17} /></Button>}
    </div>
  </article>;
}

export default function CaptainHome({ historyOnly = false }) {
  const { captain, setCaptain } = useContext(CaptainDataContext);
  const { socket } = useContext(SocketContext);
  const navigate = useNavigate();
  const [activePage, setActivePage] = useState(1);
  const [availablePage, setAvailablePage] = useState(1);
  const activeResource = useResource(historyOnly ? null : `/captains/assigned-orders/page?activePage=${activePage}&availablePage=${availablePage}`, { socket, events, interval: 20000 });
  const history = usePagedRecords("/captains/history/page", { pageSize: historyOnly ? 12 : 5 }, { socket, events });
  const [claim, setClaim] = useState(null);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const completed = history.data?.records ?? [];
  const completedPager = history.data?.pagination;
  const assignedLane = activeResource.data?.assigned;
  const availableLane = activeResource.data?.available;
  const active = assignedLane?.records ?? [];
  const queue = availableLane?.records ?? [];
  const available = captain?.acceptingDeliveries !== false;
  const hasAssignments = Boolean(assignedLane?.pagination.total);

  async function toggleAvailability() {
    setAvailabilityBusy(true);
    setActionError(null);
    try {
      const result = await api("/captains/availability", { method: "PATCH", body: { acceptingDeliveries: !available } });
      setCaptain((account) => ({ ...account, ...result }));
    } catch (error) {
      setActionError(error.message);
    } finally {
      setAvailabilityBusy(false);
    }
  }

  async function accept(id) {
    setClaim(id);
    setActionError(null);
    try {
      const { order } = await api(`/captains/orders/${id}/claim`, { method: "POST", body: { deferStart: true } });
      navigate(`/captains/live-track?order=${order._id}`);
    } catch (error) {
      setActionError(error.message);
      activeResource.refresh();
    } finally {
      setClaim(null);
    }
  }

  const activeCard = (<Card title="Active deliveries" description="Resume a delivery or check the customer’s payment.">
    {activeResource.loading ? <Skeleton /> : active.length ? <div className="delivery-grid">{active.map((order) => <DeliveryCard key={order._id} order={order} />)}</div>
      : <Empty icon={Truck} title="No active deliveries">Accepted deliveries will appear here.</Empty>}
    <QueuePager lane={assignedLane} setPage={setActivePage} />
  </Card>);
  const queueCard = (<Card title="Available orders" description={available ? "Choose an available delivery from your branch." : "Resume availability before accepting a new delivery."}>
    {activeResource.loading ? <Skeleton /> : queue.length ? <div className="delivery-grid">{queue.map((order) => <DeliveryCard key={order._id} order={order} onClaim={accept} busy={claim === order._id} canClaim={available && !claim} />)}</div>
      : <Empty title="No deliveries are waiting" />}
    <QueuePager lane={availableLane} setPage={setAvailablePage} />
  </Card>);

  if (historyOnly) return <><PageHeader title="Completed deliveries" description="Deliveries completed under your captain account." />
    <Card title="Delivery history">{history.error && <Notice>{history.error.message}</Notice>}
      {history.loading ? <Skeleton /> : <DataTable rows={completed} columns={completedColumns} pageSize={50} empty="No completed deliveries yet" />}
    {completedPager?.pages > 1 && <Pagination page={completedPager.page} pageCount={completedPager.pages} setPage={history.setPage} total={completedPager.total} pageSize={completedPager.pageSize} />}</Card></>;

  return <><PageHeader eyebrow="Captain portal" title={`Deliveries for ${captain?.name?.firstName || "you"}`} description={captain?.branchName || "Your branch deliveries"}>
    <Badge tone={available ? "success" : "neutral"}>{available ? "Accepting deliveries" : "Paused"}</Badge>
    <Button variant="secondary" busy={availabilityBusy} onClick={toggleAvailability}>{available ? "Pause new deliveries" : "Accept new deliveries"}</Button>
  </PageHeader>
  {actionError && <Notice>{actionError}</Notice>}
  {activeResource.error && <Notice action={<Button variant="text" onClick={activeResource.refresh}>Retry</Button>}>{activeResource.error.message}</Notice>}
  <div className="metrics-grid">
    <Metric icon={Truck} label="Active deliveries" value={assignedLane?.pagination.total ?? "—"} />
    <Metric icon={ClipboardList} label="Available in branch" value={availableLane?.pagination.total ?? "—"} />
    <Metric icon={PackageCheck} label="Completed deliveries" value={completedPager?.total ?? "—"} />
  </div>
  <div className="dashboard-grid captain-delivery-group">
    {hasAssignments ? <>{activeCard}{queueCard}</> : <>{queueCard}{activeCard}</>}
  </div>
  <Card title="Recent completions" action={<ActionLink variant="text" to="/captains/history">View history <ArrowRight size={16} /></ActionLink>}>
    {history.error && <Notice>{history.error.message}</Notice>}
    {history.loading ? <Skeleton /> : <DataTable label="Recent deliveries" columns={orderColumns} rows={completed.slice(0, 5)} empty="No completed deliveries yet" />}
  </Card></>;
}
