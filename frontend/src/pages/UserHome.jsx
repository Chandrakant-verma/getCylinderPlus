import { useContext, useRef, useState } from "react";
import { ArrowRight, CreditCard, History, MapPin, MessageCircle, Package, Truck } from "lucide-react";
import { api } from "../api";
import { UserDataContext } from "../contexts/contexts";
import { formatMoney, orderId, orderStatus } from "../domain/orders";
import { cancellationReasons } from "../domain/delivery";
import DeliveryTimeline, { StatusBadge } from "../features/DeliveryTimeline";
import { useCustomerOrders } from "../features/customer/useCustomerOrders";
import { orderColumns } from "../features/customer/orderColumns.jsx";
import { useResource } from "../hooks/useResource";
import { ActionLink, Button, Card, DataTable, Dialog, Empty, Notice, PageHeader, Select, Skeleton } from "../ui/Kit";

export default function UserHome() {
  const { user } = useContext(UserDataContext);
  const { data, error: priceError, loading: priceLoading, refresh: retryPrice } = useResource("/users/price");
  const { orders, active, loading, error, refresh, recentLoading } = useCustomerOrders(5);
  const bookingKey = useRef(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [dialog, setDialog] = useState(null);

  async function changeOrder() {
    if (!dialog) return;
    setBusy(true);
    setActionError(null);
    try {
      const cancelling = dialog === "cancel";
      await api(cancelling ? `/users/orders/${active._id}/cancel` : "/users/orders", {
        method: "POST", body: cancelling ? { reason } : { shippingAddress: user.address },
        idempotencyKey: cancelling ? undefined : bookingKey.current,
      });
      setDialog(null);
      refresh();
    } catch (error) {
      setActionError(error.message);
      if (error.status === 409) refresh();
    } finally {
      setBusy(false);
    }
  }

  const reached = active && orderStatus(active) === "reached";
  const bookingCard = (<Card className="booking-card" title="Book a cylinder" description="LPG refill for your registered address.">
        <div className="price-label"><Package size={17} /> Current cylinder price</div>
        {priceLoading ? <Skeleton lines={1} label="Loading price" /> : <div className="price-display">{formatMoney(data?.price)}</div>}
        {priceError && <Notice action={<Button variant="text" onClick={retryPrice}>Retry</Button>}>{priceError.message}</Notice>}
        <div className="address-inline"><MapPin size={18} /><span>{user?.address || "No delivery address on file"}</span></div>
        <Button disabled={loading || !data?.price || Boolean(active) || Boolean(error)} onClick={() => { setActionError(null); bookingKey.current = crypto.randomUUID(); setDialog("book"); }}>Book cylinder <ArrowRight size={17} /></Button>
        {active && <small className="muted">Finish your active order to book another.</small>}
      </Card>);
  const deliveryCard = (<Card title="Active order" description={active ? `Order ${orderId(active)}` : undefined} action={active && <StatusBadge order={active} />}>
        {loading ? <Skeleton /> : active ? <>
          <DeliveryTimeline order={active} portal="users" compact />
          {!reached && active.deliveryOTP && <div className="otp-box"><div><strong>Delivery code</strong><small>Share with your captain at handover.</small></div><strong className="otp-code">{active.deliveryOTP}</strong></div>}
          <div className="actions card-actions">
            {reached ? <ActionLink to={`/users/payment?order=${active._id}`}><CreditCard size={18} /> Pay {formatMoney(active.totalAmount)}</ActionLink>
              : <><ActionLink to="/users/track-order"><Truck size={18} /> Track order</ActionLink><Button variant="text" onClick={() => { setActionError(null); setReason(""); setDialog("cancel"); }}>Cancel order</Button></>}
          </div>
        </> : <Empty icon={Truck} title="No active delivery">When you book a cylinder, its progress will appear here.</Empty>}
      </Card>);

  return <>
    <PageHeader eyebrow="Customer dashboard" title={`Welcome, ${user?.name?.firstName || "customer"}`} description="Book a refill and follow your delivery from one place.">
      <ActionLink variant="secondary" to="/users/assistant"><MessageCircle size={18} /> Delivery assistant</ActionLink>
      <ActionLink variant="text" to="/users/support">Support tickets</ActionLink>
    </PageHeader>
    {error && <Notice action={<Button variant="text" onClick={refresh}>Retry</Button>}>{error.message}</Notice>}
    {actionError && !dialog && <Notice>{actionError}</Notice>}
    <div className={`dashboard-grid customer-summary${active ? " customer-summary--active" : ""}`}>
      {active ? <>{deliveryCard}{bookingCard}</> : <>{bookingCard}{deliveryCard}</>}
    </div>
    <Card title="Recent orders" action={<ActionLink variant="text" to="/users/orders"><History size={17} /> View history</ActionLink>}>
      {recentLoading ? <Skeleton /> : <DataTable label="Recent orders" columns={orderColumns} rows={orders.slice(0, 5)} empty="No orders yet" />}
    </Card>
    <Dialog open={Boolean(dialog)} onClose={() => { if (!busy) setDialog(null); }} title={dialog === "cancel" ? "Cancel this delivery?" : "Confirm your booking"}>
      <p className="muted">{dialog === "cancel" ? `Cancel order ${orderId(active)}. You can book another refill when you need it.` : `${formatMoney(data?.price)} for delivery to ${user?.address}.`}</p>
      {dialog === "cancel" && <Select label="Cancellation reason" value={reason} onChange={(event) => setReason(event.target.value)} options={[{ value: "", label: "Select a reason" }, ...cancellationReasons]} />}
      <Notice>{actionError}</Notice>
      <div className="actions dialog-actions"><Button variant="secondary" disabled={busy} onClick={() => setDialog(null)}>Go back</Button><Button busy={busy} disabled={dialog === "cancel" && !reason} variant={dialog === "cancel" ? "danger" : "primary"} onClick={changeOrder}>{dialog === "cancel" ? "Cancel delivery" : "Confirm booking"}</Button></div>
    </Dialog>
  </>;
}
