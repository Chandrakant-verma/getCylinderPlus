require("dotenv").config();
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const { KnowledgeChunk, ensureAssistantIndexes } = require("../models/assistant.models");
const { saveDraft, publish } = require("../services/assistant/knowledge");
const { settings } = require("../services/assistant/settings");
const { atlasDefinition, retrieve } = require("../services/assistant/retrieval");
const { evaluate } = require("../services/assistant/evaluation");
const HttpError = require("../services/errors");
const Branch = require("../models/branch.model");
const Cylinder = require("../models/cylinder.model");
const Order = require("../models/order.model");
const catalog = require("../knowledge/catalog.json");
const dataset = require("../knowledge/evaluation.json");

async function setupAtlas() {
  const specification = atlasDefinition();
  await KnowledgeChunk.collection.createSearchIndex(specification);
  for (let i = 0; i < 36; i += 1) {
    const indexes = await KnowledgeChunk.collection.listSearchIndexes(specification.name).toArray();
    if (indexes.some(({ queryable, status }) => queryable && status === "READY")) {
      const sample = await retrieve("Delivery OTP and handover", { cache: false });
      if (sample.semantic.length && !sample.degraded) return;
    }
    await delay(5000);
  }
  throw new HttpError(503, "Atlas vector index did not return a compatible semantic result");
}

async function stageRecords() {
  const owner = new mongoose.Types.ObjectId();
  const other = new mongoose.Types.ObjectId();
  const branch = await Branch.create({ branchName: "Isolated assistant evaluation", branchAddress: "Staging fixture", contactNumber: "9999999990" });
  await Cylinder.create({ price: "845.25" });
  const details = { branch: branch._id, totalAmount: 840, shippingAddress: "Evaluation only", deliveryOTP: "123456" };
  const expired = new Date(Date.now() - 3600000);
  await Order.create({ ...details, user: owner, createdAt: expired, deliveryStage: "OUT_FOR_DELIVERY", captain: new mongoose.Types.ObjectId(),
    tracking: { receivedAt: expired, expiresAt: expired } });
  const paid = await Order.create({ ...details, user: owner, deliveryStatus: "delivered", paymentStatus: "paid", paidAt: new Date() });
  const foreign = await Order.create({ ...details, user: other });
  return { account: { _id: owner, branch: branch._id }, lastOrder: paid.id, otherOrder: foreign.id };
}

const live = process.argv.includes("--live");
const dbName = `getcylinder_assistant_eval_${randomUUID().replaceAll("-", "")}`;
const allowed = new Set(["--live", "--retrieval-only", "--sample"]);
async function run() {
  if (process.argv.slice(2).some((argument) => !allowed.has(argument))) throw new HttpError(400, "Use --live, --retrieval-only or --sample");
  if (live && (!process.env.AI_EVAL_MONGO_URI || !process.env.GEMINI_API_KEY)) {
    throw new HttpError(400, "Live evaluation requires AI_EVAL_MONGO_URI for isolated staging and a staging GEMINI_API_KEY");
  }
  if (!live) {
    process.env.GEMINI_API_KEY = "assistant-fixture";
    process.env.AI_VECTOR_BACKEND = "local";
    process.env.GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
    require("../test-support/assistant-fixture.cjs").installFixture(require("axios"));
  }
  const config = settings();
  const uri = live ? process.env.AI_EVAL_MONGO_URI : process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 8000 });
  await ensureAssistantIndexes();
  for (const item of catalog) {
    const version = await saveDraft(item);
    await publish(version.id, { reviewApproved: true });
  }
  if (config.backend === "atlas") await setupAtlas();
  const environment = await stageRecords();
  const sample = new Set(["en-book", "en-refill", "en-otp", "hi-payment", "hinglish-reorder", "en-price", "en-paid", "en-eta",
    "en-mixed", "en-follow", "en-insufficient", "en-leak", "en-unauthorized", "en-injection"]);
  const cases = process.argv.includes("--sample") ? dataset.filter(({ id }) => sample.has(id)) : dataset;
  const result = await evaluate(cases, environment, { retrievalOnly: process.argv.includes("--retrieval-only") });
  console.log(JSON.stringify({
    mode: live ? "live Gemini on isolated staging records" : "deterministic provider fixtures",
    generationModel: config.generationModel, embeddingModel: config.embeddingModel, dimensions: config.dimensions, retrieval: config.backend,
    documents: catalog.length, activeChunks: await KnowledgeChunk.countDocuments({ publication: "published" }), ...result,
  }, null, 2));
  if (result.misses.length || result.generationFailures.length) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error instanceof HttpError ? error.message : `Evaluation failed (${error.name})`);
  process.exitCode = 1;
}).finally(async () => {
  try {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  } finally { await mongoose.disconnect(); }
});
