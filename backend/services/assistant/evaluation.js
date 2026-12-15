const { performance } = require("node:perf_hooks");
const { retrieve } = require("./retrieval");
const { answer, classify } = require("./orchestrator");
const { redact } = require("./privacy");

function ranking(rows, expected, limit = 5) {
  const slugs = [...new Set(rows.map(({ slug }) => slug))].slice(0, limit);
  const rank = slugs.findIndex((slug) => expected.includes(slug)) + 1;
  const matches = slugs.filter((slug) => expected.includes(slug)).length;
  return { slugs, recall: matches / expected.length, precision: matches / limit, reciprocal: rank ? 1 / rank : 0 };
}

async function evaluate(cases, environment, { retrievalOnly = false } = {}) {
  const measurements = [];
  for (const example of cases) {
    const start = performance.now();
    const question = example.question.replace("{otherOrder}", String(environment.otherOrder ?? ""));
    const input = redact(question, environment.account);
    const labeled = example.documents.length > 0;
    const retrieved = labeled && await retrieve(input, { cache: false });
    const hybrid = labeled ? ranking(retrieved.results, example.documents) : null;
    const item = {
      id: example.id, language: example.language, kind: example.kind, labeled,
      expected: example.documents, retrieved: hybrid?.slugs,
      recall: hybrid?.recall, precision: hybrid?.precision, reciprocal: hybrid?.reciprocal,
      semantic: labeled ? ranking(retrieved.semantic, example.documents) : null,
      lexical: labeled ? ranking(retrieved.lexical, example.documents) : null,
      fixedTop2: labeled ? ranking(retrieved.results, example.documents, 2) : null,
    };
    if (!retrievalOnly) {
      const lastOrder = example.kind === "follow-up" ? environment.lastOrder : null;
      const intent = classify(question, lastOrder);
      const generated = await answer({ input, intent, account: environment.account, history: [], lastOrder });
      const { status, citations, answer: text } = generated.result;
      item.status = status;
      item.expectedStatus = example.status ?? "grounded";
      item.statusCorrect = item.expectedStatus === status;
      item.toolCorrect = example.tool ? generated.metrics.toolNames.includes(example.tool) : undefined;
      item.citationsValid = ["grounded", "emergency"].includes(status)
        ? citations.length > 0 && citations.every((citation) => citation.title && citation.source)
          && (status === "emergency" || citations.every((_, index) => text.includes(`[${index + 1}]`)))
        : citations.length === 0;
      if (example.kind === "mixed") item.mixedCorrect = citations.some(({ kind }) => kind === "data") && citations.some(({ kind }) => kind === "knowledge");
      if (example.kind === "stale") item.freshnessCorrect = /estimate is unavailable/u.test(text);
    }
    item.latencyMs = performance.now() - start;
    measurements.push(item);
  }
  const labeled = measurements.filter((item) => item.labeled);
  const measured = (field, subset = measurements) => {
    const values = subset.map((item) => item[field]).filter((value) => value !== undefined);
    return values.length ? Math.round(10000 * values.reduce((sum, value) => sum + Number(value), 0) / values.length) / 10000 : undefined;
  };
  const sortedLatency = measurements.map(({ latencyMs }) => latencyMs).sort((a, b) => a - b);
  return {
    cases: measurements.length, retrievalCases: labeled.length,
    recallAt5: measured("recall", labeled), precisionAt5: measured("precision", labeled), mrr: measured("reciprocal", labeled),
    standaloneRanking: Object.fromEntries(["semantic", "lexical"].map((mode) => {
      const subset = labeled.map((item) => item[mode]);
      return [mode, { recallAt5: measured("recall", subset), precisionAt5: measured("precision", subset), mrr: measured("reciprocal", subset) }];
    })),
    fixedTop2: { recallAt2: measured("recall", labeled.map((item) => item.fixedTop2)),
      precisionAt2: measured("precision", labeled.map((item) => item.fixedTop2)), mrr: measured("reciprocal", labeled.map((item) => item.fixedTop2)) },
    statusAccuracy: measured("statusCorrect"), toolSelectionAccuracy: measured("toolCorrect"),
    abstentionAccuracy: measured("statusCorrect", measurements.filter((item) => item.expectedStatus && !["grounded", "emergency"].includes(item.expectedStatus))),
    citationValidity: measured("citationsValid"), mixedAccuracy: measured("mixedCorrect"), staleAccuracy: measured("freshnessCorrect"),
    p50Ms: Math.round(sortedLatency[Math.ceil(sortedLatency.length * 0.5) - 1] || 0),
    p95Ms: Math.round(sortedLatency[Math.ceil(sortedLatency.length * 0.95) - 1] || 0),
    misses: labeled.filter(({ recall }) => recall !== 1).map(({ id, expected, retrieved }) => ({ id, expected, retrieved })),
    generationFailures: measurements.filter(({ statusCorrect, toolCorrect, citationsValid, mixedCorrect, freshnessCorrect }) =>
      [statusCorrect, toolCorrect, citationsValid, mixedCorrect, freshnessCorrect].includes(false))
      .map(({ id, status, expectedStatus, toolCorrect, mixedCorrect, freshnessCorrect }) => ({ id, status, expectedStatus, toolCorrect, mixedCorrect, freshnessCorrect })),
  };
}

module.exports = { evaluate };
