require("dotenv").config();
const mongoose = require("mongoose");
const connectToDb = require("../db/db");
const { AiRun, Conversation } = require("../models/assistant.models");

async function run() {
  await connectToDb();
  const since = new Date(Date.now() - 7 * 86400000);
  const [runs, feedback] = await Promise.all([
    AiRun.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: {
      _id: { outcome: "$outcome", model: "$model", promptVersion: "$promptVersion" }, count: { $sum: 1 },
      meanMs: { $avg: "$latency" }, meanRetrievalMs: { $avg: "$retrieval" }, meanEmbeddingMs: { $avg: "$embedding" },
      meanGenerationMs: { $avg: "$generation" }, meanToolMs: { $avg: "$tools" }, inputTokens: { $sum: "$inputTokens" },
      outputTokens: { $sum: "$outputTokens" }, meanCitations: { $avg: "$evidenceCount" },
    } }]).option({ maxTimeMS: 8000 }),
    Conversation.aggregate([{ $match: { "turns.feedback.at": { $gte: since } } }, { $unwind: "$turns" },
      { $match: { "turns.feedback.at": { $gte: since } } }, { $group: { _id: "$turns.feedback.value", count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 8000 }),
  ]);
  console.log(JSON.stringify({ since, runs, feedback }, null, 2));
}

run().catch((error) => {
  console.error("Metrics command failed", error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
