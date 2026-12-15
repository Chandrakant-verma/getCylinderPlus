const definitions = {
  stockPhysical: ["Physical sellable stock", "cylinders", "snapshot", "Physical cylinders recorded by branch reconciliation and stock movements."],
  stockReserved: ["Reserved stock", "cylinders", "snapshot", "Confirmed or recovering reservations still awaiting physical dispatch."],
  stockAvailable: ["Available stock", "cylinders", "snapshot", "Physical sellable cylinders minus reservations."],
  plannedDemand: ["Forecast new bookings", "cylinders", "forecast", "Projected new bookings for the future forecast window."],
  stockGap: ["Projected stock gap", "cylinders", "forecast", "Positive difference between forecast new bookings and currently available stock, without future replenishment."],
  stockDays: ["Estimated available-stock coverage", "days", "forecast", "Available stock divided by forecast average daily new bookings."],
  revenue: ["Paid order revenue", "paise", "payment", "Sum of valid order amounts for paid orders. Paid records without a capture timestamp use booking date and are labeled legacy. Revenue describes collections, independent of operating costs."],
  paidOrders: ["Paid orders", "orders", "payment", "Orders marked paid by the server. A paid legacy record may lack new capture metadata."],
  verifiedPayments: ["Recorded captures", "orders", "payment", "Paid orders with a capture timestamp and a recorded payment reference."],
  averagePaid: ["Average paid order value", "paise", "payment", "Paid revenue divided by paid order records with a valid amount."],
  outstanding: ["Awaiting payment", "orders", "booking", "Orders in the booking cohort with verified handover and payment still pending at calculation time."],
  outstandingAmount: ["Outstanding order value", "paise", "booking", "Sum of valid amounts on orders awaiting payment in the booking cohort."],
  paymentSuccess: ["Recorded payment outcome rate", "percent", "payment", "Timestamped paid orders divided by distinct orders with a recorded capture or failure within the period. This is an order-level rate, since per-attempt history is incomplete."],
  paymentFailures: ["Orders with recorded payment failure", "orders", "payment", "Distinct orders with a retained signed failure event in the period. An order can subsequently succeed."],
  bookings: ["Bookings", "orders", "booking", "All records created in the period."],
  demand: ["Booked cylinder demand", "cylinders", "booking", "One booked cylinder per order in the current product, including subsequently cancelled bookings."],
  confirmed: ["Confirmed bookings", "orders", "booking", "Orders with a recorded confirmation event or an explicit stage at or beyond confirmation. Legacy cancelled orders without a confirmation event are excluded."],
  active: ["Active bookings", "orders", "booking", "Pending or awaiting-payment orders in the selected booking cohort at calculation time."],
  delivered: ["Delivered bookings", "orders", "booking", "Orders in the selected booking cohort that reached the delivered state."],
  completions: ["Recorded delivery completions", "orders", "completion", "Delivered orders with a completion timestamp. Paid time can stand in for missing delivery time on legacy paid records."],
  cancelled: ["Cancelled bookings", "orders", "booking", "Orders in the booking cohort with cancelled delivery status."],
  fulfillment: ["Fulfillment rate", "percent", "booking", "Delivered orders divided by all orders booked in the selected period at calculation time."],
  cancellation: ["Cancellation rate", "percent", "booking", "Cancelled orders divided by all orders booked in the selected period at calculation time."],
  unassigned: ["Unassigned pending bookings", "orders", "booking", "Pending orders without a captain in the selected booking cohort at calculation time."],
  aging: ["Aging unassigned bookings", "orders", "booking", "Unassigned pending orders older than the configured review threshold at calculation time."],
  assignment: ["Mean booking-to-assignment time", "minutes", "assignment", "Mean time from booking to recorded assignment for orders assigned during the period, excluding absent or reversed timestamps."],
  delivery: ["Mean assignment-to-delivery time", "minutes", "completion", "Mean time from assignment to completion for valid timestamp pairs."],
  fulfillmentMinutes: ["Mean end-to-end delivery time", "minutes", "completion", "Mean time from booking to completion for valid timestamp pairs."],
  medianDelivery: ["Median end-to-end delivery time", "minutes", "completion", "Approximate median of valid booking-to-completion durations, shown when at least five samples exist."],
  p90Delivery: ["P90 end-to-end delivery time", "minutes", "completion", "Approximate 90th percentile of valid durations, shown when at least 30 samples exist."],
  p95Delivery: ["P95 end-to-end delivery time", "minutes", "completion", "Approximate 95th percentile of valid durations, shown when at least 50 samples exist."],
  rating: ["Mean delivery rating", "stars", "rating", "Average of recorded ratings from one to five submitted in the period. Written feedback is excluded."],
  ratingCount: ["Rating responses", "ratings", "rating", "Count of valid submitted ratings in the period."],
  customers: ["Current customer accounts", "customers", "snapshot", "Current customer accounts in the selected account branch scope."],
  newCustomers: ["New customer accounts", "customers", "registration", "Accounts created in the period that still exist."],
  activeCustomers: ["Active customers", "customers", "booking", "Distinct customer identifiers with at least one booking in the selected period and order branch scope."],
  returning: ["Returning customers", "customers", "booking", "Active customers with an earlier booking in the same authorized order branch scope."],
  periodRetention: ["Prior cohort repeat booking rate", "percent", "booking", "Share of customers who booked in the comparison period and booked again in the selected equivalent period within the same authorized order scope."],
  repeatRate: ["Returning customer rate", "percent", "booking", "Returning customers divided by active customers in the booking period. This is a purchasing pattern, without a cohort retention window."],
  ordersPerCustomer: ["Average bookings per active customer", "orders/customer", "booking", "Customers' bookings divided by the count of distinct recorded customer identifiers."],
  etaAccuracy: ["Recorded ETA accuracy", "percent", "completion", "Unavailable because live estimates expire and are cleared. Comparable historical estimate and completion pairs are unavailable."],
  refunds: ["Refund totals", "paise", "payment", "Unavailable because this deployment stores no verified refund ledger."],
};

function metric(id, value, window, filters, calculatedAt, extra = {}) {
  const [name, unit, basis, definition] = definitions[id];
  return { id, name, unit, basis, definition, value, window, filters, calculatedAt,
    numerator: extra.numerator ?? null, denominator: extra.denominator ?? null, sampleSize: extra.sampleSize ?? null,
    coverage: extra.coverage ?? (value === null ? "unavailable" : "recorded"), limitations: extra.limitations ?? [],
  };
}

function ratio(numerator, denominator) { return denominator > 0 ? numerator / denominator * 100 : null; }
function average(total, count) { return count > 0 ? total / count : null; }

function display(value, unit) {
  if (value == null) return "Unavailable";
  if (unit === "paise") return `INR ${(value / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const number = value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return unit === "percent" ? `${number}%` : unit === "minutes" ? `${number} min` : `${number} ${unit}`;
}

module.exports = { definitions, metric, ratio, average, display };
