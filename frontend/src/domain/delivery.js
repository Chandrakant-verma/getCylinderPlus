const instant = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const localDay = new Intl.DateTimeFormat("en-IN", { dateStyle: "short", timeZone: "Asia/Kolkata" });
const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export const milestones = {
  ORDER_PLACED: "Order placed", ORDER_CONFIRMED: "Order confirmed", CAPTAIN_ASSIGNED: "Captain assigned",
  OUT_FOR_DELIVERY: "Out for delivery", ARRIVING_SOON: "Arriving soon",
  HANDOVER_VERIFIED: "Handover verified", DELIVERED: "Delivered", CANCELLED: "Cancelled",
};

export const milestoneOrder = Object.keys(milestones).filter((key) => key !== "CANCELLED");

export const cancellationReasons = [
  { value: "changed_mind", label: "Changed my mind" },
  { value: "delivery_delay", label: "Delivery delay" },
  { value: "incorrect_details", label: "Incorrect booking details" },
  { value: "other", label: "Other" },
];

export function reasonLabel(reason) {
  return cancellationReasons.find(({ value }) => value === reason)?.label ?? "Reason not recorded";
}

export function milestoneFor(order) {
  if (order?.deliveryStatus === "delivered") return "DELIVERED";
  if (order?.deliveryStatus === "cancelled") return "CANCELLED";
  if (order?.deliveryStatus === "reached") return "HANDOVER_VERIFIED";
  return order?.deliveryStage ?? (order?.captain ? "CAPTAIN_ASSIGNED" : "ORDER_PLACED");
}

export function formatInstant(value) {
  const date = new Date(value ?? "");
  return Number.isFinite(date.valueOf()) ? instant.format(date) : "Time not recorded";
}

export function arrivesToday(eta, now) {
  return eta && localDay.format(new Date(eta.latestAt)) === localDay.format(new Date(now));
}

export function etaLabel(eta, now = Date.now()) {
  if (!eta || new Date(eta.latestAt).valueOf() <= now || now - new Date(eta.calculatedAt).valueOf() >= 180000) return "";
  const earliest = new Date(eta.earliestAt);
  const latest = new Date(eta.latestAt);
  if (earliest <= new Date(now)) return `Now to ${clock.format(latest)} IST`;
  return `${clock.format(earliest)}–${clock.format(latest)} IST`;
}
