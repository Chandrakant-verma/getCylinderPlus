const HttpError = require("../errors");
const data = require("./metrics");
const series = require("./series");
const { presets, select } = require("./periods");
const { isId } = require("./access");
const { definitions } = require("./definitions");
const { retrieveBusiness } = require("../assistant/retrieval");
const { families } = require("./anomalies");
const stock = require("./inventory-tools");

const familiesByTool = {
  getInventoryOverview: ["Read reconciled physical, reserved and available branch stock totals.", null],
  getBranchInventory: ["Read physical, reserved and available inventory for the selected authorized branch.", null],
  getInventoryMovements: ["Read up to thirty recent movement types, times and quantities, without actors or private references.", null],
  getStockCoverage: ["Estimate how many days current sellable stock can cover.", null],
  getDemandSupplyComparison: ["Compare current available stock with future new-booking demand and projected gaps.", null],
  getBusinessOverview: ["Core business metrics for the selected period.", ["bookings", "revenue", "fulfillment", "active", "unassigned", "aging"]],
  getRevenueAnalytics: ["Paid revenue, period comparison, and payment trends.", ["revenue", "averagePaid", "paidOrders"]],
  getOrderAnalytics: ["Booking, order status and fulfillment counts.", ["bookings", "confirmed", "active", "delivered", "cancelled", "fulfillment"]],
  getBranchPerformance: ["Scoped branch aggregates and fulfillment.", ["bookings", "fulfillment", "revenue"]],
  getCaptainPerformance: ["Aggregate workloads and measured completion duration samples.", ["completions", "delivery"]],
  getCancellationAnalytics: ["Cancellation cohort rate, historical comparison and reason categories.", ["cancelled", "cancellation"]],
  getDeliveryPerformance: ["Recorded duration, completion and ETA evidence availability.", ["assignment", "delivery", "fulfillmentMinutes", "medianDelivery", "p90Delivery", "p95Delivery", "etaAccuracy"]],
  getCustomerAnalytics: ["Anonymous customer acquisition and repeat-booking aggregates.", ["customers", "newCustomers", "activeCustomers", "returning", "repeatRate", "periodRetention", "ordersPerCustomer"]],
  getPaymentAnalytics: ["Recorded capture, failure, outstanding payments, and refund availability.", ["verifiedPayments", "paymentSuccess", "paymentFailures", "outstanding", "outstandingAmount", "refunds"]],
  getRatingAnalytics: ["Aggregated star ratings and recorded response counts.", ["rating", "ratingCount"]],
  compareBusinessPeriods: ["Compare equivalent authorized periods.", ["revenue", "bookings", "fulfillment", "cancellation"]],
  getDemandHistory: ["Bounded historical booked-cylinder demand.", null],
  forecastDemand: ["Statistical booked-cylinder demand forecast with validation metrics.", null],
  detectBusinessAnomalies: ["Computed deviations in recorded operational series.", null],
  searchBusinessKnowledge: ["Search currently published business knowledge.", null],
  getMetricDefinition: ["Read a metric's definition and coverage limitations.", null],
};
const horizon = [7, 14, 30];
const grain = ["day", "week", "month"];
const selectionFields = ["preset", "from", "through", "branch", "compareFrom", "compareThrough"];
const calendarProperties = Object.fromEntries(["from", "through", "compareFrom", "compareThrough"].map((key) => [key, { type: "string", format: "date" }]));
const windowProperties = { preset: { type: "string", enum: presets }, ...calendarProperties };
const special = { forecastDemand: { horizon: { type: "integer", minimum: 7, maximum: 30 } },
  detectBusinessAnomalies: { metric: { type: "string", enum: Object.keys(families) } },
  getStockCoverage: { horizon: { type: "integer", minimum: 7, maximum: 30 } },
  getDemandSupplyComparison: { horizon: { type: "integer", minimum: 7, maximum: 30 } },
  getRevenueAnalytics: { grain: { type: "string", enum: grain } }, getOrderAnalytics: { grain: { type: "string", enum: grain } },
  getMetricDefinition: { metric: { type: "string", enum: Object.keys(definitions) } },
  searchBusinessKnowledge: { query: { type: "string", maxLength: 240 } },
};
const parameterOnly = new Set(["getMetricDefinition", "searchBusinessKnowledge"]);
const properties = (name) => parameterOnly.has(name) ? special[name] : { ...windowProperties, ...special[name] };
const declarations = Object.entries(familiesByTool).map(([name, [description]]) => ({
  name, description, parametersJsonSchema: { type: "object", properties: properties(name), additionalProperties: false,
    ...(parameterOnly.has(name) ? { required: name === "searchBusinessKnowledge" ? ["query"] : ["metric"] } : {}) },
}));

function validate(name, args) {
  if (!Object.hasOwn(familiesByTool, name)) throw new HttpError(400, "Unsupported analytics tool");
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length > 8) throw new HttpError(400, "Invalid analytics tool arguments");
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties(name), key)) throw new HttpError(400, "Unsupported analytics tool parameter");
    const rule = properties(name)[key];
    if (rule.enum && !rule.enum.includes(value)) throw new HttpError(400, "Invalid analytics tool parameter");
    if (rule.type === "string" && (typeof value !== "string" || value.length > (rule.maxLength ?? 40))) throw new HttpError(400, "Invalid analytics tool parameter");
  }
  if (args.horizon !== undefined && !horizon.includes(args.horizon)) throw new HttpError(400, "Choose a supported forecast horizon");
  if ((name === "getMetricDefinition" && !args.metric) || (name === "searchBusinessKnowledge" && !args.query?.trim())) {
    throw new HttpError(400, "The analytics tool requires a parameter");
  }
}

function validatedSelection(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).some((key) => !selectionFields.includes(key))) throw new HttpError(400, "Invalid analytics filters");
  if (input.branch !== undefined && input.branch !== "" && !isId(input.branch)) throw new HttpError(400, "Invalid branch");
  select(input);
  return input;
}

function aggregateTrend(daily, group) {
  if (group === "day") return daily;
  const buckets = new Map();
  for (const row of daily) {
    const date = new Date(row.date + "T00:00:00Z");
    const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
    const key = group === "month" ? row.date.slice(0, 7) : monday;
    const total = buckets.get(key) ?? { date: key, bookings: 0, cancelled: 0, revenuePaise: 0, partial: false };
    total.bookings += row.bookings;
    total.cancelled += row.cancelled;
    total.revenuePaise += row.revenuePaise;
    total.partial ||= row.partial;
    buckets.set(key, total);
  }
  return [...buckets.values()];
}

async function execute(name, args, context) {
  if (context.role !== "admin" || !context.access?.owner) throw new HttpError(403, "Administrator authorization required");
  validate(name, args);
  context.signal?.throwIfAborted();
  if (name === "searchBusinessKnowledge") {
    return { type: "knowledge", chunks: (await retrieveBusiness(context.redact(args.query), { signal: context.signal, metrics: context.metrics })).results };
  }
  if (name === "getMetricDefinition") {
    return { type: "definition", metricId: args.metric, definition: definitions[args.metric] };
  }
  const supplied = Object.fromEntries(Object.entries(args).filter(([key]) => selectionFields.includes(key)));
  const selected = context.selection.preset || context.selection.from ? context.selection : { ...context.selection, ...supplied };
  const selection = validatedSelection(selected);
  const options = { now: context.now };
  if (stock.names.includes(name)) return stock.evidence(name, context.access, selection, context.now, context.horizon ?? args.horizon ?? 7);
  if (name === "forecastDemand") return { type: "forecast", forecast: await series.forecastDemand(context.access, selection, context.horizon ?? args.horizon ?? 7, options) };
  if (name === "detectBusinessAnomalies") return { type: "anomaly", anomalies: await series.anomalies(context.access, selection, args.metric, options) };
  if (name === "getDemandHistory") return { type: "demand", history: await series.history(context.access, selection, options) };
  const forecast = await data.snapshot(context.access, selection, options);
  const ids = familiesByTool[name][1];
  const out = { type: "metrics", metrics: forecast.metrics.filter(({ id }) => ids.includes(id)), calculatedAt: forecast.calculatedAt,
    comparison: forecast.comparison.filter(({ id }) => ids.includes(id)), period: forecast.period, previousPeriod: forecast.previousPeriod, filters: forecast.filters };
  if (name === "getRevenueAnalytics" || name === "getOrderAnalytics") out.trend = aggregateTrend(forecast.daily, args.grain || "day");
  if (name === "getOrderAnalytics") out.statuses = forecast.statuses;
  if (name === "getCancellationAnalytics") out.reasons = forecast.reasons;
  if (name === "getBranchPerformance") {
    out.branches = (context.branchIds?.length ? forecast.branches.filter(({ id }) => context.branchIds.includes(id)) : forecast.branches).slice(0, 16);
  }
  if (name === "getCaptainPerformance") {
    out.captains = forecast.captains.slice(0, 12).map(({ label, open, completed, minutes, sampleSize }) => ({ label, open, completed, minutes, sampleSize }));
  }
  return out;
}

module.exports = { declarations, execute, validate, validatedSelection, selectionFields, familiesByTool };
