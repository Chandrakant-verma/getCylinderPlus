import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { api } from "../api";
import { Button, Empty, Notice, Skeleton } from "../ui/Kit";

export default function DeliveryMap({ orderId, captain, customer }) {
  const latest = useRef(captain);
  const [image, setImage] = useState(null);
  const [failure, setFailure] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const hasCaptain = Boolean(captain);
  const latitude = customer?.lat;
  const longitude = customer?.lng;

  useEffect(() => { latest.current = captain; }, [captain]);

  useEffect(() => {
    if (!orderId || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined;
    let request;
    let currentUrl;
    let requestedPoint;

    const load = async () => {
      const point = latest.current;
      if (requestedPoint && point && Math.hypot(point.lat - requestedPoint.lat, point.lng - requestedPoint.lng) < 0.0005) return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const file = await api("/maps/tracking-image", {
          method: "POST",
          body: { orderId, customer: { lat: latitude, lng: longitude }, captain: point },
          signal: controller.signal,
          format: "blob",
        });
        if (controller.signal.aborted) return;
        requestedPoint = point;
        const url = URL.createObjectURL(file);
        const oldUrl = currentUrl;
        currentUrl = url;
        setImage({ orderId, url });
        setFailure(null);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
      } catch (error) {
        if (!controller.signal.aborted) setFailure({ orderId, message: error.message });
      }
    };

    load();
    const interval = hasCaptain ? setInterval(load, 25000) : undefined;
    return () => {
      request?.abort();
      clearInterval(interval);
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [attempt, hasCaptain, latitude, longitude, orderId]);

  if (!customer) return <Empty icon={MapPin} title="Locating the delivery address" />;
  const source = image?.orderId === orderId ? image.url : null;
  const error = failure?.orderId === orderId ? failure.message : null;
  return <div className="map-content">
    {source && <img key={source} src={source} className="delivery-map" alt={hasCaptain ? "Google Maps showing the captain and delivery address" : "Google Maps showing the delivery address"} width="1280" height="760" />}
    {error && <Notice action={<Button variant="text" onClick={() => setAttempt((value) => value + 1)}>Retry map</Button>}>{error}</Notice>}
    {!source && !error && <Skeleton label="Loading delivery map" lines={2} />}
    <div className="map-legend"><span><span className="map-dot" /> Delivery address</span>{hasCaptain && <span><span className="map-dot captain-dot" /> Captain</span>}</div>
  </div>;
}
