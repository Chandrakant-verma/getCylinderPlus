import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Navigate, useNavigate } from "react-router-dom";
import { api } from "../api";
import { milestoneFor } from "../domain/delivery";
import { orderId, orderStatus } from "../domain/orders";
import { useCaptainDelivery } from "../features/captain/useCaptainDelivery";
import { ActionLink, Button, Card, Field, Notice, PageHeader, Skeleton } from "../ui/Kit";

export default function OrderReached() {
  const { id, order, loading, error } = useCaptainDelivery();
  const navigate = useNavigate();
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    try {
      await api("/captains/verifyOtp", { method: "POST", body: { orderId: id, otp } });
      navigate(`/captains/waiting-payment?order=${id}`, { replace: true });
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy(false);
    }
  }

  if (!id) return <Navigate to="/captains/home" replace />;
  if (loading) return <Card><Skeleton label="Loading order" /></Card>;
  if (error) return <Notice action={<ActionLink variant="text" to="/captains/home">Back</ActionLink>}>{error.message}</Notice>;
  if (["reached", "delivered"].includes(orderStatus(order))) return <Navigate to={`/captains/waiting-payment?order=${id}`} replace />;
  if (!["active", "pending"].includes(orderStatus(order))) return <Navigate to="/captains/home" replace />;
  if (order.deliveryStage && milestoneFor(order) === "CAPTAIN_ASSIGNED") return <Navigate to={`/captains/live-track?order=${id}`} replace />;

  return <><PageHeader title="Confirm handover" description={`Delivery ${orderId(order)}`} />
    <Card className="focused-card" title="Verify the delivery code" description="Ask the customer for the six-digit code shown on their order.">
      <form onSubmit={submit} className="form-stack">
        <Field label="Delivery OTP" name="otp" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={otp}
          onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))} required />
        {failure && <Notice>{failure}</Notice>}
        <div className="actions"><Button type="submit" busy={busy} disabled={otp.length !== 6}><ShieldCheck size={18} /> Verify OTP</Button><ActionLink to={`/captains/live-track?order=${id}`} variant="text">Back to tracking</ActionLink></div>
      </form>
    </Card>
  </>;
}
