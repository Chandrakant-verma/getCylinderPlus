import { useState } from "react";
import { BadgeCheck, CreditCard, ShieldCheck } from "lucide-react";
import { Navigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { formatMoney, orderId, orderStatus } from "../domain/orders";
import { ActionLink, Button, Card, Empty, Notice, PageHeader, Skeleton } from "../ui/Kit";
import { useCustomerOrders, useDeliveryHistory } from "../features/customer/useCustomerOrders";

let checkoutScript;

function loadRazorpayScript() {
  if (window.Razorpay) return Promise.resolve();
  if (!checkoutScript) {
    checkoutScript = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => window.Razorpay ? resolve() : reject(new Error("Razorpay Checkout could not be loaded"));
      script.onerror = () => reject(new Error("Razorpay Checkout could not be loaded. Check your connection and retry."));
      document.head.appendChild(script);
    }).catch((error) => { checkoutScript = undefined; throw error; });
  }
  return checkoutScript;
}

export default function Payment({ confirmation = false }) {
  const [params] = useSearchParams();
  const current = useCustomerOrders();
  const [checkoutOrder, setCheckoutOrder] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const selected = params.get("order") || checkoutOrder;
  const details = useDeliveryHistory("users", selected);
  const { error, loading, refresh } = selected ? details : current;
  const order = selected ? details.data?.order : current.active;
  const status = orderStatus(order);

  const verify = async (response) => {
    setBusy(true);
    setErrorMessage(null);
    try {
      await api("/users/verify", { method: "POST", body: response });
      refresh();
    } catch (error) {
      setReceipt(response);
      setErrorMessage(error.message);
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const pay = async () => {
    setCheckoutOrder(order._id);
    setBusy(true);
    setErrorMessage(null);
    try {
      await loadRazorpayScript();
      const data = await api("/users/create-order", { method: "POST", body: { orderId: order._id } });
      const payment = new window.Razorpay({
        key: data.key, amount: data.amount, currency: data.currency, order_id: data.orderId,
        name: "getCylinder+", description: "LPG cylinder delivery", handler: verify,
        modal: { ondismiss: () => { setBusy(false); refresh(); } },
      });
      payment.on("payment.failed", () => setErrorMessage("Checkout reported a failed payment. You can retry in Razorpay."));
      payment.open();
    } catch (error) {
      setErrorMessage(error.message);
      setBusy(false);
    }
  };

  if (loading) return <Card><Skeleton label="Loading payment" /></Card>;
  if (error && !order) return <Notice action={<Button variant="text" onClick={refresh}>Retry</Button>}>{error.message}</Notice>;
  if (order?.paymentStatus === "paid" && status === "delivered") {
    if (!confirmation) return <Navigate to={`/users/successful?order=${order._id}`} replace />;
    return <Card className="focused-card"><Empty icon={BadgeCheck} title="Payment confirmed" action={<ActionLink to="/users/home">Back to dashboard</ActionLink>}>Delivery {orderId(order)} is complete. Paid {formatMoney(order.totalAmount)}.</Empty></Card>;
  }
  if (!order || status !== "reached") return <Card className="focused-card"><Empty icon={CreditCard} title="No payment due" action={<ActionLink to="/users/home">View your orders</ActionLink>}>Payment opens once your captain verifies the delivery code.</Empty></Card>;

  return <><PageHeader title="Pay for your delivery" description={`Order ${orderId(order)} · Verified handover`} />
    <Card className="focused-card" title="Payment summary"><dl className="info-list"><div><dt>Delivery address</dt><dd>{order.shippingAddress}</dd></div><div><dt>Total due</dt><dd className="price-display">{formatMoney(order.totalAmount)}</dd></div></dl>
      {errorMessage && <Notice>{errorMessage}</Notice>}
      <div className="actions card-actions"><Button busy={busy} onClick={receipt ? () => verify(receipt) : pay}><CreditCard size={18} />{receipt ? "Retry payment verification" : "Pay now"}</Button><Button variant="text" onClick={refresh}>Refresh status</Button></div>
      <p className="address-inline"><ShieldCheck size={18} /> Secure checkout through Razorpay</p>
    </Card>
  </>;
}
