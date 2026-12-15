import { useContext, useEffect, useState } from "react";
import { SocketContext } from "../../contexts/contexts";
import { useResource } from "../../hooks/useResource";

const events = ["delivery:updated", "payment_completed"];

export function useTracking(orderId, enabled) {
  const { socket } = useContext(SocketContext);
  const [connected, setConnected] = useState(socket.connected);
  const [latest, setLatest] = useState(null);
  const [now, setNow] = useState(Date.now);
  const { data, error } = useResource(enabled && orderId ? `/users/orders/${encodeURIComponent(orderId)}/tracking` : null, {
    socket, events, interval: 25000,
  });

  useEffect(() => {
    const online = () => setConnected(true);
    const offline = () => setConnected(false);
    const update = (value) => {
      if (value.orderId === orderId) {
        setLatest(value);
        setNow(Date.now());
      }
    };
    socket.on("connect", online);
    socket.on("disconnect", offline);
    socket.on("tracking:updated", update);
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      socket.off("connect", online);
      socket.off("disconnect", offline);
      socket.off("tracking:updated", update);
      clearInterval(timer);
    };
  }, [orderId, socket]);

  const pushed = latest?.orderId === orderId ? latest : null;
  const stored = enabled && new Date(pushed?.receivedAt ?? 0) >= new Date(data?.receivedAt ?? 0) ? pushed ?? data : data;
  const age = stored?.receivedAt ? now - new Date(stored.receivedAt).valueOf() : Infinity;
  const available = enabled && stored?.location && new Date(stored.expiresAt).valueOf() > now;
  const status = !available ? "unavailable" : age >= 60000 ? "stale" : age >= 20000 || !connected ? "recent" : "live";
  return { ...stored, status, connected, now, error, location: available ? stored.location : null, eta: available && status !== "stale" ? stored.eta : null };
}
