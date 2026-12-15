import { useContext, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { SocketContext, UserDataContext } from "../../contexts/contexts";
import { formatDate, formatMoney, orderId, orderStatus, statuses } from "../../domain/orders";
import { reasonLabel } from "../../domain/delivery";
import DeliveryTimeline, { StatusBadge } from "../DeliveryTimeline";
import { useDeliveryHistory } from "./useCustomerOrders";
import { usePagedRecords } from "../../hooks/usePagedRecords";
import { useResource } from "../../hooks/useResource";
import { ActionLink, Button, Card, DataTable, Dialog, Field, Notice, PageHeader, Pagination, Select, Skeleton } from "../../ui/Kit";
import { orderColumns } from "./orderColumns.jsx";

const events = ["delivery:updated", "payment_completed"];

function OrderDetails({ id, onClose }) {
  const { user } = useContext(UserDataContext);
  const navigate = useNavigate();
  const { data, loading, error, refresh } = useDeliveryHistory("users", id);
  const order = data?.order;
  const [reordering, setReordering] = useState(false);
  const key = useRef(null);
  const price = useResource(reordering ? "/users/price" : null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const status = orderStatus(order);

  async function reorder() {
    setBusy(true);
    setFailure(null);
    try {
      await api(`/users/orders/${id}/reorder`, { method: "POST", idempotencyKey: key.current });
      navigate("/users/home");
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function rate(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setFailure(null);
    try {
      await api(`/users/orders/${id}/rating`, { method: "POST", body: {
        score: Number(values.get("score")), feedback: values.get("feedback") || undefined,
      } });
      refresh();
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open={Boolean(id)} onClose={onClose} title={order ? `Order ${orderId(order)}` : "Order details"}>
    {loading && <Skeleton label="Loading order details" />}
    {error && <Notice>{error.message}</Notice>}
    {order && <>
      <dl className="info-list">
        <div><dt>Booked</dt><dd>{formatDate(order.createdAt)}</dd></div>
        <div><dt>Delivery</dt><dd><StatusBadge order={order} /></dd></div>
        <div><dt>Delivery address</dt><dd>{order.shippingAddress}</dd></div>
        <div><dt>Order amount</dt><dd>{formatMoney(order.totalAmount)}</dd></div>
        <div><dt>Payment</dt><dd>{order.paymentStatus === "paid" ? `Paid${order.paidAt ? ` · ${formatDate(order.paidAt)}` : ""}` : "Not paid"}</dd></div>
        {status === "cancelled" && <div><dt>Cancellation reason</dt><dd>{reasonLabel(order.cancellation?.reason)}</dd></div>}
      </dl>
      <DeliveryTimeline order={order} portal="users" history={data} />
      <div className="actions card-actions">
        {order.paymentStatus === "paid" && order.paidAt && <ActionLink variant="secondary" to={`/users/orders/${id}/receipt`}>View payment receipt</ActionLink>}
        <ActionLink variant="text" to={`/users/support?create=1&order=${id}`}>Get support for this order</ActionLink>
      </div>
      {status === "delivered" && (order.rating ? <p className="notice notice--success" role="status">Your rating is {order.rating.score} out of 5.</p>
        : <form className="form-stack logistics-rate" onSubmit={rate}>
          <Select label="Delivery rating" name="score" required defaultValue="" options={[{ value: "", label: "Choose a rating" }, ...[1, 2, 3, 4, 5].map((score) => ({ value: score, label: `${score} out of 5` }))]} />
          <Field label="Feedback (optional)">{(props) => <textarea {...props} name="feedback" rows={2} maxLength={400} />}</Field>
          <Button type="submit" variant="secondary" busy={busy}>Submit rating</Button>
        </form>)}
      {["delivered", "cancelled"].includes(status) && <div className="card-actions">
        {reordering ? <>
          <p className="muted">New booking to {user?.address} at the current price of {formatMoney(price.data?.price)}.</p>
          {price.error && <Notice>{price.error.message}</Notice>}
          <Button busy={busy} disabled={!price.data?.price} onClick={reorder}>Confirm reorder</Button>
        </> : <Button variant="secondary" onClick={() => { key.current = crypto.randomUUID(); setReordering(true); }}>Reorder</Button>}
      </div>}
      <Notice>{failure}</Notice>
    </>}
  </Dialog>;
}

export default function OrderHistory() {
  const { socket } = useContext(SocketContext);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [params, setParams] = useSearchParams();
  const selected = params.get("order");
  function setSelected(id) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (id) next.set("order", id);
      else next.delete("order");
      return next;
    });
  }
  const { data, error, loading, refresh, page, setPage } = usePagedRecords("/users/orders/page", { search, status, from, through }, { socket, events });
  const columns = [...orderColumns, { key: "details", title: "Details", render: (order) => <Button variant="text" onClick={() => setSelected(order._id)}>View {orderId(order)}</Button> }];
  const pager = data?.pagination;

  return <><PageHeader title="Order history" description="Find past bookings, payments and cancellations." />
    <Card title="Your orders"><div className="filter-bar">
      <Field label="Search orders" type="search" placeholder="Order number or address" value={search} onChange={(event) => setSearch(event.target.value)} />
      <Select label="Status" value={status} onChange={(event) => setStatus(event.target.value)}
        options={[{ value: "", label: "All statuses" }, ...Object.entries(statuses).map(([value, item]) => ({ value, label: item.label }))]} />
      <Field label="Booked from" type="date" max={through || undefined} value={from} onChange={(event) => setFrom(event.target.value)} />
      <Field label="Booked through" type="date" min={from || undefined} value={through} onChange={(event) => setThrough(event.target.value)} />
    </div>
    {error && <Notice action={<Button variant="text" onClick={refresh}>Retry</Button>}>{error.message}</Notice>}
    {loading ? <Skeleton /> : <DataTable label="Your orders" columns={columns} rows={data?.records ?? []} pageSize={50} empty={search || status || from || through ? "No matching orders" : "No orders yet"} />}
    {pager?.pages > 1 && <Pagination page={page} pageCount={pager.pages} setPage={setPage} total={pager.total} pageSize={pager.pageSize} />}
    </Card>
    {selected && <OrderDetails key={selected} id={selected} onClose={() => setSelected(null)} />}
  </>;
}
