import { Check, Circle, CircleX, Truck } from "lucide-react";
import { Badge, Notice, Skeleton } from "../ui/Kit";
import { orderStatus, statuses } from "../domain/orders";
import { formatInstant, milestoneFor, milestones, milestoneOrder, reasonLabel } from "../domain/delivery";
import { useDeliveryHistory } from "./customer/useCustomerOrders";

export function StatusBadge({ order }) {
  const status = statuses[orderStatus(order)];
  const labels = { CAPTAIN_ASSIGNED: "Captain assigned", OUT_FOR_DELIVERY: "Out for delivery", ARRIVING_SOON: "Arriving soon" };
  return <Badge tone={status.tone}>{labels[order?.deliveryStage] ?? status.label}</Badge>;
}

export default function DeliveryTimeline({ order, portal, history, compact = false }) {
  const resource = useDeliveryHistory(portal, portal && !history ? order?._id : null);
  const data = history ?? resource.data;
  const { error, loading } = resource;
  const current = data?.milestone ?? milestoneFor(order);
  const recorded = data?.events ?? [];
  const recordedTypes = new Set(recorded.map(({ type }) => type));
  const known = [...recorded];
  if (!recordedTypes.has(current)) known.push({ id: current, type: current });

  if (loading) return <Skeleton label="Loading delivery timeline" lines={3} />;
  if (error) return <Notice>{error.message}</Notice>;

  const upcoming = compact || ["CANCELLED", "DELIVERED"].includes(current) ? [] : milestoneOrder
    .slice(milestoneOrder.indexOf(current) + 1)
    .filter((type) => !recordedTypes.has(type))
    .map((type) => ({ id: type, type, upcoming: true }));
  const entries = compact ? known.slice(-3) : [...known, ...upcoming];

  return <div className="timeline-panel">
    <ol className="milestone-list" aria-label="Delivery timeline">
      {entries.map(({ id, type, at, description, reason, upcoming }) => {
        const selected = type === current;
        const Icon = type === "CANCELLED" ? CircleX : selected ? Truck : upcoming ? Circle : Check;
        return <li key={id} data-state={selected ? "current" : upcoming ? "future" : "complete"} aria-current={selected ? "step" : undefined}>
          <span className="milestone-icon"><Icon size={17} aria-hidden="true" /></span>
          <div><strong>{milestones[type]}</strong>
            {at && <time className="muted" dateTime={at}>{formatInstant(at)}</time>}
            {description && !compact && <p>{description}</p>}
            {type === "CANCELLED" && <p>{reasonLabel(reason ?? order?.cancellation?.reason)}</p>}
          </div>
        </li>;
      })}
    </ol>
    {!compact && data?.lastUpdatedAt && <small className="muted">Last recorded update {formatInstant(data.lastUpdatedAt)} IST</small>}
  </div>;
}
