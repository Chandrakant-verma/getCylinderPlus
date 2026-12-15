import { useState } from "react";
import { Download, ReceiptText } from "lucide-react";
import { useParams } from "react-router-dom";
import { api } from "../../api";
import { formatMoney } from "../../domain/orders";
import { formatInstant } from "../../domain/delivery";
import { useResource } from "../../hooks/useResource";
import { ActionLink, Badge, Button, Card, Notice, PageHeader, Skeleton } from "../../ui/Kit";
import "./receipt.css";

export default function Receipt({ portal = "users" }) {
  const { orderId } = useParams();
  const endpoint = `/${portal}/orders/${orderId}/receipt`;
  const back = `/${portal}/${portal === "users" ? "orders" : "ordersList"}?order=${encodeURIComponent(orderId)}`;
  const receipt = useResource(`${endpoint}/details`);
  const [downloading, setDownloading] = useState(false);
  const [failure, setFailure] = useState("");
  const data = receipt.data;
  async function download() {
    setDownloading(true);
    setFailure("");
    try {
      const blob = await api(endpoint, { format: "blob" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `getcylinder-${data.reference.toLowerCase()}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) { setFailure(error.message); }
    finally { setDownloading(false); }
  }
  return <>
    <PageHeader title="Payment receipt"><ActionLink variant="secondary" to={back}>Back to order</ActionLink></PageHeader>
    {receipt.loading && <Card><Skeleton label="Loading payment receipt" /></Card>}
    <Notice>{receipt.error?.message}</Notice>
    {data && <Card className="payment-receipt">
      <div className="payment-receipt-heading"><span className="tile-icon"><ReceiptText size={22} aria-hidden="true" /></span>
        <div><p className="muted">Amount paid</p><h2>{formatMoney(data.amountPaise / 100)}</h2></div><Badge tone="success">Verified capture</Badge>
      </div>
      <dl className="info-list">{[["Receipt reference", data.reference], ["Order reference", data.orderReference], ["Paid on", formatInstant(data.paidAt)],
        ["Customer", data.customer], ["LPG cylinders", data.quantity], ["Payment method", data.method], ["Payment reference", data.paymentReference], ["Delivery branch", data.branch]]
        .filter(([, value]) => value != null).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <p className="muted">This receipt records the captured payment. Tax invoice details are unavailable.</p>
      <Notice>{failure}</Notice>
      <div className="actions card-actions"><Button onClick={download} busy={downloading}><Download size={17} /> Download receipt PDF</Button></div>
    </Card>}
  </>;
}
