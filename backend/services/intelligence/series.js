const { performance } = require("node:perf_hooks");
const { branchFilter } = require("./access");
const { shift, dayKey, select, validateDay } = require("./periods");
const { demand, payments } = require("./queries");
const { forecast } = require("./forecast");
const { scan, families } = require("./anomalies");

const performanceMetrics = { forecasts: 0, forecastMs: 0, anomalies: 0, anomalyMs: 0 };

async function history(access, selection, { now = new Date(), analytics = false } = {}) {
  const { current } = select(selection, now);
  const today = dayKey(now, current.timeZone);
  const cutoff = current.through >= today ? shift(today, -1) : current.through;
  const from = analytics ? [shift(current.from, -56), shift(cutoff, -365)].sort().at(-1) : shift(cutoff, -209);
  const period = select({ from, through: cutoff }, now, current.timeZone).current;
  const match = await branchFilter(access, selection.branch);
  const [orders, revenue] = await Promise.all([demand(match, period), analytics ? payments(match, period) : null]);
  const byDate = new Map(orders.map((row) => [row._id, row]));
  const amounts = new Map((revenue?.daily ?? []).map((row) => [row._id, row]));
  const configured = process.env.BI_COVERAGE_FROM ? validateDay(process.env.BI_COVERAGE_FROM) : null;
  const first = configured ?? orders[0]?._id;
  const last = configured ? cutoff : orders.at(-1)?._id;
  const observations = Array.from({ length: period.days }, (_, i) => {
    const date = shift(period.from, i);
    const covered = first && date >= first && date <= last;
    const order = byDate.get(date);
    return { date, value: order?.bookings ?? (covered ? 0 : null), cancelled: order?.cancelled ?? 0,
      revenuePaise: amounts.has(date) ? Number(amounts.get(date).revenue) : covered ? 0 : null,
      coverage: order ? "observed" : covered ? "covered zero" : "unknown" };
  });
  return { observations, current, cutoff, configured: Boolean(configured), calculatedAt: now,
    warnings: [configured
      ? "An operator-supplied data coverage date establishes when empty days mean zero captured bookings."
      : "Days between observed bookings are treated as covered. Leading and trailing days without observed bookings are unknown."],
  };
}

async function forecastDemand(access, selection, horizon, options) {
  const start = performance.now();
  performanceMetrics.forecasts += 1;
  try {
    const result = await history(access, selection, options);
    const predicted = forecast(result.observations, horizon, { timeZone: result.current.timeZone, now: result.calculatedAt });
    return { ...predicted, scope: { branch: selection.branch ?? null }, warnings: [...result.warnings, ...predicted.warnings] };
  } finally { performanceMetrics.forecastMs += performance.now() - start; }
}

async function anomalies(access, selection, metric, options) {
  const start = performance.now();
  performanceMetrics.anomalies += 1;
  try {
    const result = await history(access, selection, { ...options, analytics: true });
    const kinds = metric ? [metric] : Object.keys(families);
    const inRange = (date) => date >= result.current.from && date <= result.cutoff;
    const analyzed = kinds.map((key) => scan(result.observations, key));
    const evaluatedDays = new Set(analyzed.flatMap(({ evaluated }) => evaluated.filter(inRange))).size;
    const findings = analyzed.flatMap(({ anomalies }) => anomalies).filter(({ date }) => inRange(date));
    return { status: evaluatedDays ? "available" : "insufficient", evaluatedDays, anomalies: findings.sort((a, b) => b.date.localeCompare(a.date) || Math.abs(b.deviation) - Math.abs(a.deviation)).slice(0, 80),
      history: result.observations.filter(({ date }) => date >= result.current.from), warnings: result.warnings, period: result.current, calculatedAt: result.calculatedAt };
  } finally { performanceMetrics.anomalyMs += performance.now() - start; }
}

module.exports = { history, forecastDemand, anomalies, performanceMetrics };
