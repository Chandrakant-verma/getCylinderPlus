import { useContext, useEffect, useState } from "react";
import { ExternalLink, Navigation, ShieldCheck } from "lucide-react";
import { Navigate } from "react-router-dom";
import { api } from "../api";
import { CaptainDataContext, SocketContext } from "../contexts/contexts";
import { orderId, orderStatus } from "../domain/orders";
import { milestoneFor, milestones } from "../domain/delivery";
import DeliveryTimeline, { StatusBadge } from "../features/DeliveryTimeline";
import { useCaptainDelivery } from "../features/captain/useCaptainDelivery";
import { useResource } from "../hooks/useResource";
import { ActionLink, Button, Card, Notice, PageHeader, Skeleton } from "../ui/Kit";
import DeliveryMap from "./DeliveryMap";

export default function LiveTrackForCaptain() {
  const { captain } = useContext(CaptainDataContext);
  const { socket } = useContext(SocketContext);
  const { id, order, loading, error, refresh } = useCaptainDelivery();
  const status = orderStatus(order);
  const owned = Boolean(order && order.captain === captain?._id);
  const current = milestoneFor(order);
  const pending = owned && order.deliveryStatus === "pending";
  const sharing = pending && ["OUT_FOR_DELIVERY", "ARRIVING_SOON"].includes(current);
  const coords = useResource(pending ? `/maps/get-coordinates?address=${encodeURIComponent(order.shippingAddress)}` : null);
  const [geo, setGeo] = useState(null);
  const [action, setAction] = useState({});
  const [connection, setConnection] = useState(socket.connected);

  useEffect(() => {
    const online = () => setConnection(true);
    const offline = () => setConnection(false);
    socket.on("connect", online);
    socket.on("disconnect", offline);
    return () => {
      socket.off("connect", online);
      socket.off("disconnect", offline);
    };
  }, [socket]);

  useEffect(() => {
    if (!sharing || !connection || !navigator.geolocation) return undefined;
    let latest;
    let lastSent = 0;
    let sampledAt = 0;
    let refreshing = false;
    let disposed = false;
    const send = () => {
      if (!latest || !socket.connected || Date.now() - sampledAt >= 25000) return;
      socket.emit("location_update_from_captain_for_server", { orderId: id, locationData: latest });
      lastSent = Date.now();
    };
    const fix = ({ coords }) => {
      if (disposed) return;
      latest = { lat: coords.latitude, lng: coords.longitude };
      sampledAt = Date.now();
      setGeo({ id, position: latest });
      if (Date.now() - lastSent >= 8000) send();
    };
    const failed = () => {
      if (disposed) return;
      latest = undefined;
      setGeo({ id, error: "Allow location access to share progress with the customer." });
    };
    const settings = { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 };
    const watch = navigator.geolocation.watchPosition(fix, failed, settings);
    const interval = setInterval(() => {
      if (Date.now() - sampledAt < 20000) return send();
      if (refreshing) return;
      refreshing = true;
      navigator.geolocation.getCurrentPosition((position) => { refreshing = false; fix(position); },
        () => { refreshing = false; failed(); }, settings);
    }, 10000);
    return () => {
      disposed = true;
      clearInterval(interval);
      navigator.geolocation.clearWatch(watch);
    };
  }, [sharing, connection, id, socket]);

  async function advance(next) {
    setAction({ busy: next });
    try {
      await api(`/captains/orders/${id}/${next}`, { method: "POST" });
      refresh();
      setAction({});
    } catch (error) {
      refresh();
      setAction({ error: error.message });
    }
  }

  if (!id) return <Navigate to="/captains/home" replace />;
  if (loading) return <Card><Skeleton label="Loading delivery" /></Card>;
  if (error) return <Notice action={<ActionLink variant="text" to="/captains/home">Back to deliveries</ActionLink>}>{error.message}</Notice>;
  if (["reached", "delivered"].includes(status)) return <Navigate to={`/captains/waiting-payment?order=${id}`} replace />;
  if (owned && status === "cancelled") return <><PageHeader title="Cancelled delivery" /><Card title="Delivery history"><DeliveryTimeline order={order} portal="captains" /></Card></>;
  if (!pending) return <Notice action={<ActionLink variant="text" to="/captains/home">Back to deliveries</ActionLink>}>This delivery is no longer assigned to you.</Notice>;

  const position = sharing && geo?.id === id ? geo.position : undefined;
  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(order.shippingAddress)}&travelmode=driving`;
  return <><PageHeader title="Navigate to customer" description={`Delivery ${orderId(order)} · ${milestones[current]}`}><StatusBadge order={order} /></PageHeader>
    <div className="dashboard-grid tracking-grid">
      <Card title="Delivery route" description={!sharing ? "Start this delivery when you are ready to leave." : !connection ? "Reconnecting to share your location." : position ? "Your location is being shared with the customer." : "Turn on location access to share your progress."}>
        <p className="address-inline"><Navigation size={18} />{order.shippingAddress}</p>
        <div className="actions mobile-critical">
          {current === "CAPTAIN_ASSIGNED" && <Button busy={action.busy === "start"} onClick={() => advance("start")}>Start delivery</Button>}
          {current === "OUT_FOR_DELIVERY" && <Button variant="secondary" busy={action.busy === "arriving"} onClick={() => advance("arriving")}>Mark arriving soon</Button>}
          {sharing && <ActionLink to={`/captains/reached?order=${id}`}><ShieldCheck size={18} /> Reached customer</ActionLink>}
          <a className="button button--secondary" href={mapsUrl} target="_blank" rel="noreferrer">Open directions <ExternalLink size={16} /></a>
        </div>
        {action.error && <Notice>{action.error}</Notice>}
        {sharing && geo?.id === id && geo.error && <Notice>{geo.error}</Notice>}
        {sharing && !navigator.geolocation && <Notice>Location sharing requires a secure browser connection.</Notice>}
        {coords.error ? <Notice>{coords.error.message}</Notice> : <DeliveryMap orderId={id} customer={coords.data} captain={position} />}
      </Card>
      <Card title="Delivery progress"><DeliveryTimeline order={order} portal="captains" /></Card>
    </div>
  </>;
}
