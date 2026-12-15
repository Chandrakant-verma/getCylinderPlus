import { useContext } from "react";
import { useSearchParams } from "react-router-dom";
import { CaptainDataContext, SocketContext } from "../../contexts/contexts";
import { useResource } from "../../hooks/useResource";

const events = ["delivery:updated", "payment_completed", "order_made"];

export function useCaptainDelivery() {
  const { socket } = useContext(SocketContext);
  const { currentOrder } = useContext(CaptainDataContext);
  const [params] = useSearchParams();
  const id = params.get("order") ?? currentOrder?._id;
  const resource = useResource(id ? `/captains/orders/${encodeURIComponent(id)}` : null, { socket, events, interval: 20000 });
  return { ...resource, id, order: resource.data?.order };
}
