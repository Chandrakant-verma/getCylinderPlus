const median = (values) => {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
};
const weekday = (date) => new Date(date).getUTCDay();
const families = {
  bookings: { name: "Daily bookings", minimum: 2, read: (day) => day.value, unit: "orders" },
  revenue: { name: "Daily paid revenue", minimum: 10000, read: (day) => day.revenuePaise, unit: "paise" },
  cancellation: { name: "Daily cancellation rate", minimum: 5, read: (day) => day.value >= 10 ? day.cancelled / day.value * 100 : null, unit: "percent" },
};

function scan(series, metric) {
  const spec = families[metric];
  const threshold = Math.max(2.5, Math.min(8, Number(process.env.BI_ANOMALY_THRESHOLD) || 3.5));
  const usable = series.filter((day) => !day.partial && day.value !== null)
    .map((day) => ({ ...day, measurement: spec.read(day) }));
  const anomalies = [];
  const evaluated = [];
  for (const [index, current] of usable.entries()) {
    if (!Number.isFinite(current.measurement)) continue;
    const prior = usable.slice(Math.max(0, index - 56), index).filter(({ measurement }) => Number.isFinite(measurement));
    const sameWeekday = prior.filter(({ date }) => weekday(date) === weekday(current.date));
    const seasonal = sameWeekday.length >= 6;
    const baseline = seasonal ? sameWeekday : prior.slice(-21);
    if (baseline.length < (seasonal ? 6 : 14)) continue;
    evaluated.push(current.date);
    const values = baseline.map(({ measurement }) => measurement);
    const center = median(values);
    const mad = median(values.map((value) => Math.abs(value - center)));
    const scale = Math.max(mad * 1.4826, spec.minimum / threshold);
    const deviation = (current.measurement - center) / scale;
    if (Math.abs(deviation) < threshold || Math.abs(current.measurement - center) < spec.minimum) continue;
    anomalies.push({
      id: `${metric}:${current.date}`, metric, name: spec.name, unit: spec.unit, date: current.date, observed: current.measurement,
      expected: center, lower: Math.max(0, center - threshold * scale),
      upper: Math.min(spec.unit === "percent" ? 100 : Infinity, center + threshold * scale),
      deviation, severity: Math.abs(deviation) >= threshold * 1.6 ? "high" : "review", sampleSize: baseline.length,
      method: seasonal ? "Weekday median and median absolute deviation" : "Rolling median and median absolute deviation",
      evidence: { baselineFrom: baseline[0].date, baselineThrough: baseline.at(-1).date, threshold, denominator: metric === "cancellation" ? current.value : null },
    });
  }
  return { anomalies, evaluated };
}

const detect = (series, metric) => scan(series, metric).anomalies;
module.exports = { detect, scan, families };
