const { dayKey, shift } = require("./periods");

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const horizonRequirements = { 7: 28, 14: 42, 30: 90 };
const valid = (value) => Number.isFinite(value) && value >= 0;
const clamp = (value) => Math.max(0, value);

function smooth(series, alpha, beta = 0) {
  let level = series[0];
  let trend = beta && series.length >= 14 ? (mean(series.slice(7, 14)) - mean(series.slice(0, 7))) / 7 : 0;
  for (const observed of series.slice(1)) {
    const next = alpha * observed + (1 - alpha) * (level + trend);
    trend = beta ? beta * (next - level) + (1 - beta) * trend : 0;
    level = next;
  }
  return [level, trend];
}

const models = {
  naive: (values, horizon) => Array(horizon).fill(values.at(-1)),
  seasonalNaive: (values, horizon) => Array.from({ length: horizon }, (_, i) => values.at(-7 + i % 7)),
  movingAverage7: (values, horizon) => Array(horizon).fill(mean(values.slice(-7))),
  expSmoothing: (values, horizon) => Array(horizon).fill(smooth(values, 0.3)[0]),
  dampedHolt: (values, horizon) => {
    const [level, trend] = smooth(values, 0.35, 0.15);
    return Array.from({ length: horizon }, (_, i) => clamp(level + trend * 0.9 * (1 - 0.9 ** (i + 1)) / 0.1));
  },
};

function errors(values, model, from, through, horizon, step = 1) {
  const observations = [];
  for (let origin = from; origin < through; origin += step) {
    const train = values.slice(0, origin);
    const scale = mean(train.slice(1).map((number, index) => Math.abs(number - train[index])));
    const predicted = models[model](train, horizon);
    for (let lead = 0; lead < horizon && origin + lead < through; lead += 1) {
      const actual = values[origin + lead];
      observations.push({ lead: lead + 1, actual, predicted: predicted[lead], error: Math.abs(actual - predicted[lead]), scale });
    }
  }
  return observations;
}

function accuracy(observations) {
  const actual = observations.reduce((total, row) => total + row.actual, 0);
  const scaled = observations.filter(({ scale }) => scale > 0);
  return {
    samples: observations.length,
    mae: observations.length ? mean(observations.map(({ error }) => error)) : null,
    rmse: observations.length ? Math.sqrt(mean(observations.map(({ error }) => error ** 2))) : null,
    wape: actual ? observations.reduce((sum, row) => sum + row.error, 0) / actual : null,
    mase: scaled.length && scaled.length === observations.length ? mean(scaled.map(({ error, scale }) => error / scale)) : null,
  };
}

function bands(calibration, horizon) {
  return Array.from({ length: horizon }, (_, index) => {
    const sample = calibration.filter(({ lead }) => lead === index + 1).map(({ error }) => error).sort((a, b) => a - b);
    if (sample.length < 20) return null;
    return { radius: sample[Math.min(sample.length - 1, Math.ceil((sample.length + 1) * 0.8) - 1)], samples: sample.length };
  });
}

function forecast(series, horizon, { timeZone = "Asia/Kolkata", now = new Date() } = {}) {
  const minimum = horizonRequirements[horizon];
  const ordered = [...series].sort((a, b) => a.date.localeCompare(b.date));
  const complete = ordered.filter(({ date }) => date < dayKey(now, timeZone));
  const latest = complete.at(-1);
  const history = complete.slice(-210);
  const warnings = [
    "Booked demand counts one cylinder per booking and includes later cancellations.",
    "Forecasts estimate demand. Inventory, lead times, and replenishment constraints are unavailable.",
  ];
  let start = history.length;
  while (start > 0 && valid(history[start - 1].value) && (start === history.length || shift(history[start - 1].date, 1) === history[start].date)) start -= 1;
  const training = history.slice(start);
  const base = { horizon, history, trainingSize: training.length, createdAt: now, timeZone, warnings };
  if (!minimum || training.length < minimum) return { ...base, status: "insufficient", minimum, points: [],
    reason: "There are too few contiguous, covered, complete days for this horizon." };
  if (latest && shift(latest.date, 7) < dayKey(now, timeZone)) warnings.push("Training ends more than a week before the current business day. Forecast dates are anchored to the selected historical cutoff.");
  const values = training.map(({ value }) => value);
  const selectionEnd = Math.floor(values.length * 0.58);
  const calibrationEnd = Math.floor(values.length * 0.81);
  const startOrigin = Math.max(10, selectionEnd - 50);
  const ranking = Object.keys(models).map((id) => ({
    id, ...accuracy(errors(values, id, startOrigin, selectionEnd, horizon, 3)),
  })).sort((a, b) => (a.mae ?? Infinity) - (b.mae ?? Infinity) || (a.rmse ?? Infinity) - (b.rmse ?? Infinity));
  const selected = ranking[0].id;
  const calibration = errors(values, selected, selectionEnd, calibrationEnd, horizon);
  const uncertainty = bands(calibration, horizon);
  const heldOut = errors(values, selected, calibrationEnd, values.length, horizon);
  const measuredCoverage = heldOut.filter(({ lead }) => uncertainty[lead - 1] !== null);
  const coverage = measuredCoverage.length ? mean(measuredCoverage.map(({ error, lead }) => Number(error <= uncertainty[lead - 1].radius))) : null;
  const lastDate = training.at(-1).date;
  const points = models[selected](values, horizon).map((value, i) => ({
    date: shift(lastDate, i + 1), predicted: clamp(value),
    lower: uncertainty[i] ? clamp(value - uncertainty[i].radius) : null,
    upper: uncertainty[i] ? value + uncertainty[i].radius : null,
  }));
  if (uncertainty.some((band) => band === null)) warnings.push("Some forecast horizons have too few chronological calibration errors for an interval.");
  return { ...base, status: "available", model: selected, trainingFrom: training[0].date, trainingThrough: lastDate,
    methodology: "Chronological rolling-origin MAE model selection, independent calibration, and a final held-out backtest",
    validation: { ...accuracy(heldOut), origins: values.length - calibrationEnd, from: training[calibrationEnd].date, through: lastDate, intervalCoverage: coverage, intervalSamples: measuredCoverage.length },
    intervals: uncertainty.some(Boolean) ? "Empirical 80% residual bands from a separate chronological calibration period" : null,
    baseline: { model: "naive", ...accuracy(errors(values, "naive", calibrationEnd, values.length, horizon)), origins: values.length - calibrationEnd },
    ranking, points,
  };
}

module.exports = { forecast, errors, accuracy, horizonRequirements };
