import { CreditCard, ExternalLink, LocateFixed, Truck } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { orderId, orderStatus } from "../domain/orders";
import { arrivesToday, etaLabel, formatInstant } from "../domain/delivery";
import DeliveryTimeline, { StatusBadge } from "../features/DeliveryTimeline";
import { useCustomerOrders, useDeliveryHistory } from "../features/customer/useCustomerOrders";
import { useTracking } from "../features/customer/useTracking";
import { useResource } from "../hooks/useResource";
import { ActionLink, Badge, Card, Empty, Notice, PageHeader, Skeleton } from "../ui/Kit";
import DeliveryMap from "./DeliveryMap";

const locationLabels = { live: "Live location", recent: "Recently updated location", stale: "Stale location", unavailable: "Location unavailable" };

export default function LiveTracking() {
  const [params] = useSearchParams();
  const selected = params.get("order");
  const current = useCustomerOrders();
  const details = useDeliveryHistory("users", selected);
  const order = selected ? details.data?.order : current.active;
  const { loading, error } = selected ? details : current;
  const pending = order?.deliveryStatus === "pending";
  const reached = orderStatus(order) === "reached";
  const coords = useResource(pending ? `/maps/get-coordinates?address=${encodeURIComponent(order.shippingAddress)}` : null);
  const tracking = useTracking(order?._id, pending);
  const liveCaptain = tracking.location;
  const arrival = etaLabel(tracking.eta, tracking.now);
  const otp = useResource(selected && pending ? `/users/get-otp?orderId=${encodeURIComponent(selected)}` : null);

  if (loading) return <Card><Skeleton label="Loading current delivery" /></Card>;
  if (error && !order) return <Notice>{error.message}</Notice>;
  if (!order) return <><PageHeader title="Track your order" /><Card><Empty icon={Truck} title="No delivery to track" action={<ActionLink to="/users/home">Go to dashboard</ActionLink>}>Your active booking will appear here.</Empty></Card></>;

  const destination = encodeURIComponent(order.shippingAddress);
  const mapUrl = liveCaptain
    ? `https://www.google.com/maps/dir/?api=1&origin=${liveCaptain.lat},${liveCaptain.lng}&destination=${destination}&travelmode=driving`
    : `https://www.google.com/maps/search/?api=1&query=${destination}`;
  const code = order.deliveryOTP ?? otp.data;
  return <><PageHeader title="Track your order" description={`Delivery ${orderId(order)}`}><StatusBadge order={order} /></PageHeader>
    <div className="dashboard-grid tracking-grid">
      <div className="logistics-stack">
        {pending && <Card title="Estimated arrival" action={<Badge tone={tracking.connected ? "success" : "warning"}>{tracking.connected ? "Connected" : "Reconnecting"}</Badge>}>
          <strong className="estimate-value">{arrival || "Delivery time unavailable"}</strong>
          {arrival && <p className="muted">{arrivesToday(tracking.eta, tracking.now) ? "Estimated to arrive today." : "Routing estimate."} Last calculated {formatInstant(tracking.eta.calculatedAt)} IST.</p>}
          {!arrival && <p className="muted">{order.captain ? "An estimate appears when a fresh captain location and driving route are available." : "Preparing your order."}</p>}
        </Card>}
        <Card title={reached ? "Handover verified" : pending ? "Delivery map" : "Delivery summary"}>
          {reached ? <ActionLink to={`/users/payment?order=${order._id}`}><CreditCard size={18} /> Go to payment</ActionLink>
            : pending ? <>
              <p className="map-status">{locationLabels[tracking.status]}{tracking.receivedAt && tracking.location && ` · Last received ${formatInstant(tracking.receivedAt)} IST`}</p>
              {tracking.status === "live" && <p className="sr-only">Captain location is being shared.</p>}
              {tracking.error && <Notice>{tracking.error.message}</Notice>}
              {coords.error ? <Notice>{coords.error.message}</Notice> : <DeliveryMap orderId={order._id} customer={coords.data} captain={liveCaptain} />}
              <a className="button button--secondary card-actions" href={mapUrl} target="_blank" rel="noreferrer">Open in Google Maps <ExternalLink size={16} /></a>
            </> : <ActionLink variant="secondary" to="/users/orders">View order history</ActionLink>}
        </Card>
      </div>
      <Card title="Delivery timeline"><div className="address-inline"><LocateFixed size={18} />{order.shippingAddress}</div>
        <DeliveryTimeline order={order} portal="users" history={details.data} />
        {pending && code && <div className="otp-box"><div><strong>Delivery code</strong><small>Share at handover.</small></div><strong className="otp-code">{code}</strong></div>}
      </Card>
    </div>
  </>;
}
