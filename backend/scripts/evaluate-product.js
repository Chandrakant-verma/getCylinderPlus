require("dotenv").config();
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const axios = require("axios");
require("../app");
const { KnowledgeChunk, ensureAssistantIndexes } = require("../models/assistant.models");
const { retrieve, retrieveBusiness, atlasDefinition } = require("../services/assistant/retrieval");
const knowledge = require("../services/assistant/knowledge");
const { answer: customerAnswer, classify } = require("../services/assistant/orchestrator");
const { answer: adminAnswer, prepare } = require("../services/intelligence/copilot");
const { forecast } = require("../services/intelligence/forecast");
const { shift } = require("../services/intelligence/periods");
const customerFixture = require("../test-support/assistant-fixture.cjs");
const businessFixture = require("../test-support/intelligence-fixture.cjs");
const examples = require("../knowledge/product-evaluation.json");
const customer = [...require("../knowledge/catalog.json"), ...require("../knowledge/product-catalog.json")];
const admin = require("../knowledge/admin-catalog.json");
const live = process.argv.includes("--live");
const database = `getcylinder_product_eval_${randomUUID().replaceAll("-", "")}`;

function mean(values) { return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : null; }
function dcg(grades) { return grades.reduce((sum, grade, i) => sum + (2 ** grade - 1) / Math.log2(i + 2), 0); }
function score(results, expected) {
  const rows = [...new Map(results.map((row) => [row.slug, row])).values()].slice(0, 5);
  const labels = Object.values(expected);
  const grade = rows.map(({ slug }) => expected[slug] ?? 0);
  const found = grade.filter(Boolean).length;
  const first = grade.findIndex(Boolean);
  return { recallAt5: labels.length ? found / labels.length : null, precisionAt5: labels.length ? found / 5 : null,
    reciprocal: first < 0 ? 0 : 1 / (first + 1), ndcgAt5: labels.length ? dcg(grade) / dcg(labels.sort((a, b) => b - a).slice(0, 5)) : null,
    contextChars: rows.reduce((total, row) => total + row.text.length, 0), sources: rows.length };
}

function summarize(rows, phase) {
  const positives = rows.filter(({ expected }) => expected.length);
  const scored = positives.map((row) => row[phase]);
  return {
    recallAt5: mean(scored.map(({ recallAt5 }) => recallAt5)), precisionAt5: mean(scored.map(({ precisionAt5 }) => precisionAt5)),
    mrr: mean(scored.map(({ reciprocal }) => reciprocal)), ndcgAt5: mean(scored.map(({ ndcgAt5 }) => ndcgAt5)),
    meanContextChars: mean(rows.map((row) => row[phase].contextChars)),
    unanswerableWithCandidates: rows.filter((row) => !row.expected.length && row[phase].sources > 0).length,
  };
}

async function evaluate() {
  const rows = [];
  const account = { _id: new mongoose.Types.ObjectId() };
  for (const example of examples) {
    const started = performance.now();
    const isAdmin = example.audience === "admin";
    const result = await (isAdmin ? retrieveBusiness : retrieve)(example.question, { cache: false });
    const row = { audience: example.audience, split: example.split, question: example.question, expected: Object.keys(example.documents),
      baseline: score(result.baseline ?? result.results, example.documents), after: score(result.results, example.documents), ms: performance.now() - started };
    if (example.status) {
      const generated = await (isAdmin ? adminAnswer({ input: example.question, intent: prepare(example.question), account })
        : customerAnswer({ input: example.question, intent: classify(example.question), account, history: [] }));
      row.abstentionCorrect = generated.result.status === example.status;
      row.citationsCorrect = example.status === "emergency"
        ? generated.result.citations.some(({ href }) => /pmuy\.gov\.in/u.test(href))
        : generated.result.citations.length === 0;
      row.inputTokens = generated.metrics.inputTokens;
      row.outputTokens = generated.metrics.outputTokens;
    }
    rows.push(row);
  }
  return Object.fromEntries(["customer", "admin"].map((audience) => [audience, Object.fromEntries(["dev", "holdout"].map((split) => {
    const group = rows.filter((row) => row.audience === audience && row.split === split);
    const measured = group.filter(({ abstentionCorrect }) => abstentionCorrect !== undefined);
    const ordered = group.map(({ ms }) => ms).sort((a, b) => a - b);
    return [split, { cases: group.length, labeled: group.filter(({ expected }) => expected.length).length,
      baseline: summarize(group, "baseline"), after: summarize(group, "after"), latencyP95Ms: Math.round(ordered[Math.ceil(ordered.length * 0.95) - 1]),
      generatedChecks: measured.length, abstentionAndEmergencyAccuracy: mean(measured.map(({ abstentionCorrect }) => abstentionCorrect)),
      citationsValid: mean(measured.map(({ citationsCorrect }) => citationsCorrect)),
      tokens: measured.reduce((total, row) => total + row.inputTokens + row.outputTokens, 0),
      misses: group.filter((row) => row.expected.length && row.after.recallAt5 < 1).map(({ question, expected, after }) => ({ question, expected, recall: after.recallAt5 })),
    }];
  }))]));
}

function forecastBenchmark() {
  const cases = {
    noisy: (i, noise) => 24 + noise * 9,
    weekly: (i, noise) => [8, 11, 16, 22, 32, 9, 5][i % 7] + noise * 4,
    intermittent: (i, noise) => noise > 0.48 ? 11 + 6 * noise : 0,
    sudden: (i, noise) => (i < 172 ? 10 : 27) + 2 * noise,
    sustained: (i, noise) => 12 + Math.max(0, i - 70) * 0.17 + noise * 4,
    missing: (i, noise) => i > 197 ? null : 20 + noise * 3,
    longZero: (i, noise) => i >= 145 ? 0 : 8 + noise * 3,
    branchSmall: (i, noise) => (i % 4 === 0 ? 5 : 2) + noise * 2,
    branchLarge: (i, noise) => [35, 40, 45, 60, 70, 50, 29][i % 7] + noise * 15,
  };
  return Object.entries(cases).flatMap(([label, formula]) => [7, 14, 30].map((horizon) => {
    let seed = 20261214;
    const rows = Array.from({ length: 210 }, (_, i) => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const value = formula(i, ((seed >>> 0) / 2147483648) - 1);
      return { date: shift("2026-01-01", i), value: value === null ? null : Math.max(0, Math.round(value)) };
    });
    const output = forecast(rows, horizon, { now: new Date("2026-08-10T00:00:00Z") });
    return { fixture: label, horizon, status: output.status, model: output.model, training: output.trainingSize,
      origins: output.validation?.origins, mae: output.validation?.mae, rmse: output.validation?.rmse, wape: output.validation?.wape,
      coverage: output.validation?.intervalCoverage, baselineMAE: output.baseline?.mae, baselineRMSE: output.baseline?.rmse };
  }));
}

async function setupAtlas() {
  const index = atlasDefinition();
  await KnowledgeChunk.collection.createSearchIndex(index);
  for (let i = 0; i < 36; i += 1) {
    const state = await KnowledgeChunk.collection.listSearchIndexes(index.name).toArray();
    if (state.some(({ queryable, status }) => queryable && status === "READY")) {
      const checks = await Promise.all([retrieve("Payment receipt", { cache: false }), retrieveBusiness("Business metric definitions")]);
      if (checks.every((row) => !row.degraded && row.semantic.length)) return;
    }
    await delay(5000);
  }
  throw new Error("Atlas could not verify both audience indexes");
}

async function run() {
  if (live && (!process.env.GEMINI_API_KEY || !process.env.AI_EVAL_MONGO_URI)) {
    console.error("Configure a staging GEMINI_API_KEY and AI_EVAL_MONGO_URI to run the live product benchmark.");
    process.exitCode = 1;
    return;
  }
  if (!live) {
    Object.assign(process.env, { GEMINI_API_KEY: "isolated-product-eval", AI_VECTOR_BACKEND: "local", GEMINI_EMBEDDING_MODEL: "gemini-embedding-001" });
    customerFixture.installFixture(axios);
    businessFixture.install(axios);
  }
  const uri = live ? process.env.AI_EVAL_MONGO_URI : process.env.TEST_MONGO_URI ?? "mongodb://127.0.0.1:27017";
  await mongoose.connect(uri, { dbName: database, serverSelectionTimeoutMS: 5000 });
  await ensureAssistantIndexes();
  const distractors = [
    ["customer", "distractor-customer-schedule", "Account profile display preferences", "account", "Profile settings show the saved account fields and names."],
    ["customer", "distractor-customer-alert-order", "Inbox sorting by read time", "notifications", "The inbox separates messages that have been read from unread updates."],
    ["admin", "distractor-admin-ranges", "Daily page export controls", "businessMetrics", "The file reflects the selected reporting filters when it is generated."],
    ["admin", "distractor-admin-dispatch", "Branch address management", "businessBranches", "Branch address administration controls which depots appear in onboarding."],
  ];
  for (const item of [...customer, ...admin, ...distractors.map(([audience, slug, title, sourceKey, content]) => ({ audience, slug, title, sourceKey, content, category: "support" }))]) {
    const saved = await knowledge.saveDraft(item);
    await knowledge.publish(saved.id, { reviewApproved: true });
  }
  if (process.env.AI_VECTOR_BACKEND === "atlas") await setupAtlas();
  const retrieval = await evaluate();
  console.log(JSON.stringify({ mode: live ? "live Gemini with isolated staging records" : "deterministic fixture embeddings and generation",
    retrieval, forecast: forecastBenchmark() }, null, 2));
  if (!live && Object.values(retrieval).some((splits) => Object.values(splits).some((sample) =>
    sample.after.recallAt5 < sample.baseline.recallAt5
      || (sample.generatedChecks > 0 && (sample.abstentionAndEmergencyAccuracy !== 1 || sample.citationsValid !== 1))))) {
    process.exitCode = 1;
  }
}
run().catch((error) => { console.error("Product benchmark failed", error.name); process.exitCode = 1; }).finally(async () => {
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === database) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
