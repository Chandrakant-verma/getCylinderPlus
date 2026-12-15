import { statuses } from "../../domain/orders";

const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });

export function chartMetrics(data) {
  const months = new Map();
  for (const [field, rows] of [["orders", data.bookingsByMonth], ["revenue", data.revenueByMonth]]) {
    for (const { _id, value } of rows) {
      if (!_id) continue;
      const row = months.get(_id) ?? { label: monthLabel.format(new Date(`${_id}-01T00:00:00Z`)), orders: 0, revenue: 0 };
      row[field] = value;
      months.set(_id, row);
    }
  }
  return {
    ...data,
    trend: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([, value]) => value),
    distribution: Object.entries(data.counts).map(([status, value]) => ({ status, value, ...statuses[status] })),
  };
}
