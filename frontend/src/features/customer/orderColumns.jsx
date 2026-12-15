import { formatDate, formatMoney, orderId } from "../../domain/orders";
import { StatusBadge } from "../DeliveryTimeline";

export const orderColumns = [
  { key: "order", title: "Order", render: orderId },
  { key: "created", title: "Booked", render: (order) => formatDate(order.createdAt) },
  { key: "amount", title: "Amount", render: (order) => formatMoney(order.totalAmount) },
  { key: "status", title: "Status", render: (order) => <StatusBadge order={order} /> },
];
