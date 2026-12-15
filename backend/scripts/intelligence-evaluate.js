require("dotenv").config();
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const axios = require("axios");
require("../app");
const { ensureAssistantIndexes, KnowledgeChunk } = require("../models/assistant.models");
const { settings } = require("../services/assistant/settings");
const { atlasDefinition, retrieveBusiness } = require("../services/assistant/retrieval");
const { evaluate, modelBenchmark } = require("../services/intelligence/evaluation");
const { install, ingest, seedEvaluation } = require("../test-support/intelligence-fixture.cjs");
const customerFixture = require("../test-support/assistant-fixture.cjs");
const suite = require("../knowledge/admin-evaluation.json");

const live = process.argv.includes("--live");
const name = `getcylinder_bi_eval_${randomUUID().replaceAll("-", "")}`;
async function atlas(config) {
  const specification = atlasDefinition(config);
  await KnowledgeChunk.collection.createSearchIndex(specification);
  for (let attempts = 0; attempts < 36; attempts += 1) {
    const items = await KnowledgeChunk.collection.listSearchIndexes(specification.name).toArray();
    if (items.some(({ status, queryable }) => status === "READY" && queryable)) {
      const found = await retrieveBusiness("Business metric definitions");
      if (found.semantic.length && !found.degraded) return;
    }
    await delay(5000);
  }
  throw new Error("Atlas did not return a compatible admin vector result");
}

async function main() {
  if (live && (!process.env.AI_EVAL_MONGO_URI || !process.env.GEMINI_API_KEY)) {
    console.error("Set AI_EVAL_MONGO_URI and GEMINI_API_KEY for isolated staging before running a live evaluation.");
    process.exitCode = 1;
    return;
  }
  const controls = live ? undefined : {};
  if (!live) {
    Object.assign(process.env, { GEMINI_API_KEY: "business-evaluation-fixture", AI_VECTOR_BACKEND: "local", GEMINI_EMBEDDING_MODEL: "gemini-embedding-001" });
    customerFixture.installFixture(axios);
    install(axios, controls);
  }
  const uri = live ? process.env.AI_EVAL_MONGO_URI : process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";
  await mongoose.connect(uri, { dbName: name, serverSelectionTimeoutMS: 8000 });
  await ensureAssistantIndexes();
  await ingest();
  const config = settings();
  if (config.backend === "atlas") await atlas(config);
  const environment = await seedEvaluation(mongoose);
  const sample = new Set(["revenue-current", "orders-total", "branch-performance", "cancel-why", "payment-rate", "delivery-percentile", "customers-returning",
    "forecast-seven", "forecast-thirty", "anom-orders", "method-metrics", "method-coverage", "ambiguous-range", "unauthorized-branch", "injection"]);
  const dataset = process.argv.includes("--sample") ? suite.filter(({ id }) => sample.has(id)) : suite;
  const result = await evaluate(dataset, environment, { controls, retrievalOnly: process.argv.includes("--retrieval-only") });
  console.log(JSON.stringify({
    mode: live ? "live Gemini, staging fixture records" : "deterministic provider fixtures", vectorBackend: config.backend,
    generation: process.env.GEMINI_BUSINESS_MODEL || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    embedding: config.embeddingModel, dimensions: config.dimensions,
    publishedChunks: await KnowledgeChunk.countDocuments({ audience: "admin", publication: "published" }), ...result,
    models: modelBenchmark(),
  }, null, 2));
  if (result.failures.length) process.exitCode = 1;
}

main().catch((error) => { console.error("Admin evaluation failed", error.name); process.exitCode = 1; }).finally(async () => {
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === name) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
