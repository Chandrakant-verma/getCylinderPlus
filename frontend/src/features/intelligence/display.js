export const endpoint = "/admins/intelligence";
export const optionsFor = (rows) => rows.map(([value, label]) => ({ value, label }));
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
export const fmt = (value, unit) => value == null ? "Unavailable" : unit === "paise" ? currency.format(value / 100)
  : `${number.format(value)}${{ percent: "%", minutes: " min" }[unit] ?? ""}`;
export const dateTime = (value) => value ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "";
export const periodLabel = (period) => period ? `${period.from} to ${period.through} · ${period.timeZone}${period.partial ? " · partial period" : ""}` : "";
export const branchColumns = [
  { key: "name", title: "Branch" }, { key: "bookings", title: "Bookings" }, { key: "delivered", title: "Delivered" },
  { key: "revenuePaise", title: "Paid revenue", render: (row) => fmt(row.revenuePaise, "paise") },
  { key: "fulfillmentRate", title: "Fulfillment", render: (row) => fmt(row.fulfillmentRate, "percent") },
  { key: "endToEndMinutes", title: "Delivery time", render: (row) => row.durationSamples ? `${fmt(row.endToEndMinutes, "minutes")} · ${row.durationSamples}` : "Unavailable" },
];
