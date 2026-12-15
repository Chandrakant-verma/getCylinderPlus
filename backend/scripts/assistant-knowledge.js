require("dotenv").config();
const mongoose = require("mongoose");
const connectToDb = require("../db/db");
const { KnowledgeHead, KnowledgeChunk, ensureAssistantIndexes } = require("../models/assistant.models");
const { saveDraft, publish } = require("../services/assistant/knowledge");
const { atlasDefinition } = require("../services/assistant/retrieval");

async function run() {
  const mode = process.argv[2] || "--ingest";
  if (mode === "--index-config") {
    console.log(JSON.stringify({ collection: KnowledgeChunk.collection.name, ...atlasDefinition() }, null, 2));
    return;
  }
  if (!["--ingest", "--update-catalog", "--reindex"].includes(mode)) throw new Error("Use --ingest, --update-catalog, --reindex or --index-config");
  await connectToDb();
  await ensureAssistantIndexes();
  const totals = { versions: 0, chunks: 0, embeddingsGenerated: 0 };
  const records = mode === "--reindex"
    ? await KnowledgeHead.find({ activeVersion: { $ne: null } }).select("activeVersion").lean()
    : (process.argv.includes("--admin") ? require("../knowledge/admin-catalog.json") : [...require("../knowledge/catalog.json"), ...require("../knowledge/product-catalog.json")]);
  for (const record of records) {
    if (mode === "--ingest" && await KnowledgeHead.exists({ _id: record.slug, activeNumber: { $gt: 0 } })) continue;
    const draft = mode === "--reindex" ? null : await saveDraft(record);
    const result = await publish(record.activeVersion || draft.id, { reviewApproved: Boolean(draft) });
    totals.versions += 1;
    totals.chunks += result.chunks;
    totals.embeddingsGenerated += result.embedded;
    console.log(draft ? `${draft.slug}@${draft.version}` : record._id, result.status, result.chunks, result.embedded);
  }
  console.log(JSON.stringify(totals));
}

run().catch((error) => {
  const HttpError = require("../services/errors");
  console.error(error instanceof HttpError ? error.message : `Knowledge command failed (${error.name})`);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
