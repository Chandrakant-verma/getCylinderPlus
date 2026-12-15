const { performance } = require("node:perf_hooks");
const { select, shift } = require("./periods");
const { branchFilter } = require("./access");
const { metric, ratio, average } = require("./definitions");
const query = require("./queries");
const HttpError = require("../errors");

const cache = new Map();
const counters = { reads: 0, hits: 0, queryMs: 0, errors: 0 };
const expiration = 25000;
const agingHours = () => Math.max(1, Math.min(168, Number(process.env.BI_AGING_HOURS) || 24));
const number = (value) => Number(value ?? 0);

function money(value) {
  const amount = number(value);
  if (!Number.isSafeInteger(amount)) throw new HttpError(503, "Financial totals exceed the supported precision");
  return amount;
}

function summarize({ booked, payments, fulfillment, customers }, period, filters, now) {
  const b = booked.totals[0] ?? {};
  const p = payments.totals[0] ?? {};
  const f = fulfillment.totals[0] ?? {};
  const c = customers;
  const row = (id, value, extra) => metric(id, value ?? null, period, filters, now, extra);
  const calculatedRate = (id, n, d, extra) => row(id, ratio(n, d), { numerator: n, denominator: d, sampleSize: d, ...extra });
  const amount = p.paid && !p.amounts ? null : money(p.revenue);
  const issued = number(p.verified);
  const legacy = number(p.legacy);
  const subtotalCoverage = p.paid > p.amounts ? "partial amount coverage" : legacy ? "includes legacy booking-date attribution" : "recorded";
  const timing = f.legacy ? [`${f.legacy} completions use the paid timestamp as a legacy fallback.`] : [];
  const outcome = number(p.outcomes);
  const bookings = number(b.orders);
  return [
    row("revenue", amount, { sampleSize: number(p.amounts), denominator: number(p.paid), coverage: subtotalCoverage }),
    row("paidOrders", number(p.paid), { sampleSize: number(p.paid), coverage: legacy ? "includes legacy paid records" : "recorded" }),
    row("verifiedPayments", issued, { sampleSize: issued }),
    row("averagePaid", p.amounts ? Math.round(amount / p.amounts) : null, { numerator: amount, denominator: number(p.amounts), sampleSize: number(p.amounts) }),
    row("outstanding", number(b.outstanding), { sampleSize: bookings }),
    row("outstandingAmount", b.outstanding && !b.outstandingAmounts ? null : money(b.outstandingAmount), { sampleSize: number(b.outstandingAmounts), denominator: number(b.outstanding) }),
    calculatedRate("paymentSuccess", issued, outcome),
    row("paymentFailures", number(p.failed), { sampleSize: outcome }),
    row("bookings", bookings, { sampleSize: bookings }), row("demand", bookings, { sampleSize: bookings }),
    row("confirmed", number(b.confirmed), { sampleSize: bookings }),
    row("active", number(b.active), { sampleSize: bookings }), row("delivered", number(b.delivered), { sampleSize: bookings }),
    row("completions", number(f.completions), { sampleSize: number(f.completions), limitations: timing }),
    row("cancelled", number(b.cancelled), { sampleSize: bookings }),
    calculatedRate("fulfillment", number(b.delivered), bookings), calculatedRate("cancellation", number(b.cancelled), bookings),
    row("unassigned", number(b.unassigned), { sampleSize: bookings }),
    row("aging", number(b.aging), { sampleSize: bookings, limitations: [`Review threshold: ${agingHours()} hours.`] }),
    row("assignment", f.assignment, { sampleSize: number(f.nAssignment) }),
    row("delivery", f.delivery, { sampleSize: number(f.nDelivery), limitations: timing }),
    row("fulfillmentMinutes", f.endToEnd, { sampleSize: number(f.nEndToEnd), limitations: timing }),
    ...[["medianDelivery", 5], ["p90Delivery", 30], ["p95Delivery", 50]].map(([id, minimum], i) =>
      row(id, f.nEndToEnd >= minimum ? f.percentiles?.[i] : null, { sampleSize: number(f.nEndToEnd), limitations: timing })),
    row("rating", f.averageRating, { sampleSize: number(f.nRating) }),
    row("ratingCount", number(f.nRating), { sampleSize: number(f.nRating) }),
    row("customers", number(c.customers), { sampleSize: number(c.customers) }),
    row("newCustomers", number(c.newCustomers), { sampleSize: number(c.customers) }),
    row("activeCustomers", number(c.activeCustomers), { sampleSize: number(c.activeCustomers) }),
    row("returning", number(c.returning), { sampleSize: number(c.activeCustomers) }),
    calculatedRate("periodRetention", number(c.retained), number(c.previousCustomers)),
    calculatedRate("repeatRate", number(c.returning), number(c.activeCustomers)),
    row("ordersPerCustomer", average(number(c.orders), number(c.activeCustomers)), { numerator: number(c.orders), denominator: number(c.activeCustomers), sampleSize: number(c.activeCustomers) }),
    row("etaAccuracy", null), row("refunds", null),
  ];
}

function byKey(rows) { return new Map(rows.map((row) => [String(row._id), row])); }

async function detail(raw, period) {
  const bookings = byKey(raw.booked.branches);
  const revenue = byKey(raw.payments.branches);
  const completions = byKey(raw.fulfillment.branches);
  const work = byKey(raw.booked.workload);
  const captainCompletions = byKey(raw.fulfillment.captains);
  const groups = (...maps) => [...new Set(maps.flatMap((map) => [...map.keys()]))];
  const branchIds = groups(bookings, revenue, completions);
  const captainIds = groups(work, captainCompletions);
  const [branchNames, captainNames] = await Promise.all([
    query.branchLabels(branchIds.filter((id) => id !== "null" && id !== "undefined")),
    query.captainLabels(captainIds),
  ]);
  const branches = branchIds.map((id) => {
    const b = bookings.get(id);
    const f = completions.get(id);
    return {
      id, name: branchNames.get(id) || "Unmapped branch", bookings: number(b?.orders), delivered: number(b?.delivered),
      cancelled: number(b?.cancelled), revenuePaise: money(revenue.get(id)?.revenue),
      fulfillmentRate: ratio(number(b?.delivered), number(b?.orders)), endToEndMinutes: f?.endToEnd ?? null,
      durationSamples: number(f?.samples), unassigned: number(b?.unassigned),
    };
  }).sort((a, b) => b.bookings - a.bookings || a.id.localeCompare(b.id)).slice(0, 60);
  const captains = captainIds.map((id, index) => ({
    id, label: `Captain ${index + 1}`, name: captainNames.get(id) || "Unmapped captain",
    open: number(work.get(id)?.orders), completed: number(captainCompletions.get(id)?.orders),
    minutes: captainCompletions.get(id)?.samples >= 5 ? captainCompletions.get(id).delivery : null,
    sampleSize: number(captainCompletions.get(id)?.samples),
  }));
  const dailyBookings = byKey(raw.booked.daily);
  const dailyPayments = byKey(raw.payments.daily);
  const daily = Array.from({ length: period.days }, (_, i) => {
    const date = shift(period.from, i);
    const b = dailyBookings.get(date);
    const p = dailyPayments.get(date);
    return { date, bookings: number(b?.bookings), cancelled: number(b?.cancelled), revenuePaise: money(p?.revenue),
      observed: Boolean(b || p), partial: date === period.through && period.partial };
  });
  return { branches, captains, daily, statuses: raw.booked.status.map(({ _id, orders }) => ({ status: _id, count: orders })),
    reasons: raw.booked.cancellations.filter(({ orders }) => orders > 0).map(({ _id, orders }) => ({ reason: _id, count: orders })),
  };
}

async function load(filter, period, now, comparison) {
  const [booked, payments, fulfillment, customers] = await Promise.all([
    query.booked(filter, period, now, agingHours()), query.payments(filter, period),
    query.fulfillment(filter, period), query.customers(filter, period, comparison),
  ]);
  return { booked, payments, fulfillment, customers };
}

function compare(current, prior, equivalent) {
  return current.map(({ id, value, unit }, i) => {
    const before = prior[i].value;
    const comparable = equivalent && value !== null && before !== null && unit !== "snapshot" && id !== "customers";
    const delta = comparable ? value - before : null;
    return { id, current: value, prior: id === "customers" ? null : before, delta,
      percentChange: delta !== null && before !== 0 ? delta / Math.abs(before) * 100 : null,
      percentagePoints: unit === "percent" ? delta : null,
    };
  });
}

async function snapshot(access, selection, { now = new Date(), refresh = false } = {}) {
  const { current, previous, comparable, preset } = select(selection, now);
  const branch = selection.branch || null;
  const key = JSON.stringify([access.fingerprint, branch, current.from, current.through, previous.from, previous.through, current.timeZone, comparable]);
  const match = await branchFilter(access, branch ?? undefined);
  counters.reads += 1;
  const cached = cache.get(key);
  if (!refresh && cached?.until > Date.now()) {
    counters.hits += 1;
    return { ...await cached.promise, freshness: "cached" };
  }
  const start = performance.now();
  const filters = { branch, scope: access.branches === null ? "all permitted branches" : "granted branches" };
  const promise = (async () => {
    const [actual, baseline] = await Promise.all([load(match, current, now, comparable ? previous : undefined), load(match, previous, now)]);
    const metrics = summarize(actual, current, filters, now);
    const prior = summarize(baseline, previous, filters, now);
    return { metrics, prior, comparison: compare(metrics, prior, comparable), period: current, previousPeriod: previous,
      comparable, preset, filters, calculatedAt: now, ...await detail(actual, current) };
  })();
  if (cache.size >= 70) cache.delete(cache.keys().next().value);
  cache.set(key, { promise, until: Date.now() + expiration });
  try { return { ...await promise, freshness: "fresh" }; }
  catch (error) {
    counters.errors += 1;
    if (cache.get(key)?.promise === promise) cache.delete(key);
    if (error.code === 50) throw new HttpError(503, "The analytics query timed out. Try a narrower period.");
    throw error;
  } finally { counters.queryMs += performance.now() - start; }
}

module.exports = { snapshot, counters, compare };
