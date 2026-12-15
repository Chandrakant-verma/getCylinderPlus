import { useContext } from "react";
import { SocketContext } from "../../contexts/contexts";
import { useResource } from "../../hooks/useResource";

const events = ["delivery:updated", "otp_verified", "payment_completed"];

export function useCustomerOrders(recentLimit) {
  const { socket } = useContext(SocketContext);
  const resource = useResource("/users/orders/current", { socket, events, interval: 20000 });
  const recent = useResource(recentLimit ? `/users/orders/page?pageSize=${recentLimit}` : null, { socket, events });
  return {
    ...resource, orders: recent.data?.records ?? [], active: resource.data?.order,
    refresh: () => { resource.refresh(); recent.refresh(); }, recentLoading: recent.loading,
  };
}

export function useDeliveryHistory(portal, orderId) {
  const { socket } = useContext(SocketContext);
  return useResource(orderId ? `/${portal}/orders/${encodeURIComponent(orderId)}/history` : null, {
    socket, events, interval: 20000,
  });
}
