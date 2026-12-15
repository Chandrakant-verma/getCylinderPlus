const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
const date = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export const statuses = {
  pending: { label: "Pending", tone: "neutral", chart: "#64748b" },
  active: { label: "In delivery", tone: "info", chart: "#3b82f6" },
  reached: { label: "Awaiting payment", tone: "warning", chart: "#d97706" },
  delivered: { label: "Delivered", tone: "success", chart: "#059669" },
  cancelled: { label: "Cancelled", tone: "danger", chart: "#dc5264" },
  unknown: { label: "Status unavailable", tone: "neutral", chart: "#94a3b8" },
};

export function orderStatus(order) {
  const delivery = order?.deliveryStatus ?? order?.status;
  if (["canceled", "cancelled"].includes(delivery)) return "cancelled";
  if (delivery === "delivered" || (delivery === "reached" && order.paymentStatus === "paid")) return "delivered";
  if (["in_transit", "out_for_delivery", "assigned"].includes(delivery) || (delivery === "pending" && order.captain)) return "active";
  return ["pending", "reached"].includes(delivery) ? delivery : "unknown";
}

export function orderId(order) {
  return order?._id ? `#${order._id.slice(-7).toUpperCase()}` : "—";
}

export function formatMoney(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? inr.format(Number(value)) : "—";
}

export function formatDate(value) {
  return value && Number.isFinite(new Date(value).valueOf()) ? date.format(new Date(value)) : "—";
}

export function personName(account) {
  return [account?.name?.firstName, account?.name?.lastName].filter(Boolean).join(" ") || "—";
}
