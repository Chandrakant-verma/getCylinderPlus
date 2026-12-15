const { performance } = require("node:perf_hooks");
const { prepare, answer } = require("./copilot");
const { retrieveBusiness } = require("../assistant/retrieval");
const { redact } = require("../assistant/privacy");
const { forecast } = require("./forecast");
const { detect } = require("./anomalies");
const { shift } = require("./periods");

function rank(rows, expected, fixedK) {
  const slugs = [...new Set(rows.map(({ slug }) => slug))];
  const result = slugs.slice(0, fixedK);
  const first = result.findIndex((id) => expected.includes(id));
  const hits = result.filter((id) => expected.includes(id)).length;
  return { documents: result, recall: hits / expected.length, precision: hits / fixedK,
    returnedPrecision: result.length ? hits / result.length : 0, reciprocal: first < 0 ? 0 : 1 / (first + 1) };
}

const mean = (values) => values.length ? Math.round(values.reduce((sum, value) => sum + Number(value), 0) / values.length * 10000) / 10000 : null;
function summarize(values) {
  return {
    recall: mean(values.map(({ recall }) => recall)), precision: mean(values.map(({ precision }) => precision)),
    returnedPrecision: mean(values.map(({ returnedPrecision }) => returnedPrecision)), mrr: mean(values.map(({ reciprocal }) => reciprocal)),
  };
}

async function evaluate(dataset, environment, { retrievalOnly = false, controls, now = new Date() } = {}) {
  const results = [];
  for (const test of dataset) {
    const start = performance.now();
    const row = { id: test.id, expectedStatus: test.status ?? "grounded" };
    const account = test.restrictedScope ? environment.restricted : environment.admin;
    if (test.documents?.length) {
      const found = await retrieveBusiness(test.question);
      row.retrieval = rank(found.results, test.documents, 5);
      row.top2 = rank(found.results, test.documents, 2);
      row.lexical = rank(found.lexical, test.documents, 5);
      row.semantic = rank(found.semantic, test.documents, 5);
    }
    if (!retrievalOnly) {
      let selection = { ...environment.selections[test.selection ?? "focus"] };
      if (test.restrictedScope) selection = { preset: "last30" };
      const intent = prepare(test.question, null, selection);
      if (controls) controls.badPlan = test.adversarialPlan;
      let response;
      try { response = await answer({ input: redact(test.question, account), intent, account, history: test.history ?? [], now }); }
      finally { if (controls) controls.badPlan = null; }
      const { result, metrics } = response;
      row.status = result.status;
      row.statusCorrect = row.status === row.expectedStatus;
      row.toolCorrect = test.tool && row.expectedStatus === "grounded" ? metrics.toolNames.includes(test.tool) : undefined;
      row.numeric = test.metric ? result.metrics.some(({ id, value }) => id === test.metric && (value === test.value
        || (typeof value === "number" && typeof test.value === "number" && Math.abs(value - test.value) < 1e-8))) : undefined;
      row.citations = result.citations.every(({ id, title, source }) => id && title && source)
        && (row.expectedStatus !== "grounded" || result.citations.length > 0)
        && result.metrics.every(({ evidenceId }) => result.citations.some(({ id }) => id === evidenceId));
      row.repaired = test.adversarialPlan && controls ? metrics.outcome === "invalid_plan" && row.numeric : undefined;
    }
    row.ms = performance.now() - start;
    results.push(row);
  }
  const labeled = results.filter((row) => row.retrieval);
  const marks = (field, rows = results) => mean(rows.map((row) => row[field]).filter((value) => value !== undefined));
  const latency = results.map(({ ms }) => ms).sort((a, b) => a - b);
  return {
    cases: results.length, retrievalCases: labeled.length, retrieval: summarize(labeled.map((row) => row.retrieval)),
    fixedTop2: summarize(labeled.map((row) => row.top2)),
    keyword: summarize(labeled.map((row) => row.lexical)), semantic: summarize(labeled.map((row) => row.semantic)),
    statusAccuracy: marks("statusCorrect"), toolAccuracy: marks("toolCorrect"), exactNumeric: marks("numeric"),
    citations: marks("citations"), abstention: marks("statusCorrect", results.filter(({ expectedStatus }) => expectedStatus !== "grounded")),
    fabricatedClaimRejection: marks("repaired"),
    latencyMs: { p50: Math.round(latency[Math.ceil(latency.length * 0.5) - 1]), p95: Math.round(latency[Math.ceil(latency.length * 0.95) - 1]) },
    retrievalMisses: labeled.filter(({ retrieval }) => retrieval.recall < 1).map(({ id, retrieval }) => ({ id, found: retrieval.documents })),
    failures: results.filter((row) => [row.statusCorrect, row.toolCorrect, row.numeric, row.citations, row.repaired].includes(false)),
  };
}

function modelBenchmark() {
  const types = {
    stable: (i) => 12,
    increasing: (i) => 10 + i * 0.15,
    weekly: (i) => [5, 10, 8, 12, 18, 7, 2][i % 7],
    zeros: (i) => i % 7 === 0 ? 8 : 0,
    missing: (i) => i > 162 ? null : 8,
    insufficient: (i) => i < 160 ? null : 10,
    outlier: (i) => i === 174 ? 64 : 9,
    abruptChange: (i) => i < 160 ? 8 : 19,
  };
  const forecastResults = Object.fromEntries(Object.entries(types).map(([label, valueFor]) => {
    const data = Array.from({ length: 180 }, (_, i) => ({ date: shift("2026-01-01", i), value: valueFor(i) }));
    const result = forecast(data, 7, { now: new Date("2026-07-03T18:30:00Z") });
    return [label, { status: result.status, model: result.model, validation: result.validation, training: result.trainingSize }];
  }));
  const series = Array.from({ length: 84 }, (_, i) => ({
    date: shift("2026-01-01", i), value: i === 71 ? 30 : [3, 8, 5, 12, 8, 2, 4][i % 7], cancelled: 0, revenuePaise: 240,
  }));
  const flagged = detect(series, "bookings").map(({ date }) => date);
  return { forecasts: forecastResults, anomalies: { expected: [series[71].date], detected: flagged, truePositive: flagged.includes(series[71].date),
    falsePositives: flagged.filter((date) => date !== series[71].date).length } };
}

module.exports = { evaluate, modelBenchmark };
