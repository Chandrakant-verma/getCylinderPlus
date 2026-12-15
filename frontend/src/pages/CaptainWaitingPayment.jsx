import { BadgeCheck, CreditCard } from "lucide-react";
import { Navigate } from "react-router-dom";
import { formatMoney, orderId, orderStatus } from "../domain/orders";
import DeliveryTimeline from "../features/DeliveryTimeline";
import { useCaptainDelivery } from "../features/captain/useCaptainDelivery";
import { ActionLink, Button, Card, Empty, Notice, PageHeader, Skeleton } from "../ui/Kit";

export default function WaitingPayment() {
  const { id, order, loading, error, refresh } = useCaptainDelivery();

  if (!id) return <Navigate to="/captains/home" replace />;
  if (loading) return <Card><Skeleton label="Checking payment status" /></Card>;
  if (error) return <Notice action={<Button variant="text" onClick={refresh}>Retry</Button>}>{error.message}</Notice>;
  const status = orderStatus(order);
  if (status === "delivered" && order.paymentStatus === "paid") {
    return <Card className="focused-card"><Empty icon={BadgeCheck} title="Delivery complete" action={<ActionLink to="/captains/home">Back to deliveries</ActionLink>}>Customer payment of {formatMoney(order.totalAmount)} has been confirmed.</Empty></Card>;
  }
  if (status !== "reached") return <Navigate to="/captains/home" replace />;

  return <><PageHeader title="Waiting for payment" description={`Delivery ${orderId(order)} · OTP verified`} />
    <Card className="focused-card" title="Customer checkout"><DeliveryTimeline order={order} portal="captains" compact />
      <div className="notice notice--info" role="status"><CreditCard size={20} /><div>Waiting for the customer to pay <strong>{formatMoney(order.totalAmount)}</strong>.</div></div>
      <div className="actions card-actions"><Button variant="secondary" onClick={refresh}>Check payment</Button><ActionLink variant="text" to="/captains/home">Back to deliveries</ActionLink></div>
    </Card>
  </>;
}
