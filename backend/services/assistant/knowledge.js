const { randomUUID } = require("node:crypto");
const { KnowledgeHead, KnowledgeVersion, KnowledgeChunk } = require("../../models/assistant.models");
const HttpError = require("../errors");
const { embeddings } = require("./gemini");
const { settings, sources } = require("./settings");
const { chunksFor, validateDocument } = require("./content");

async function saveDraft(input) {
  const data = validateDocument(input);
  const head = await KnowledgeHead.findOneAndUpdate({ _id: data.slug }, { $setOnInsert: { activeNumber: 0 } }, { upsert: true, returnDocument: "after" });
  if (head.activeVersion) {
    const active = await KnowledgeVersion.findOne({ _id: head.activeVersion, hash: data.hash, archivedAt: null });
    if (active) return active;
  }
  const identity = { slug: data.slug, hash: data.hash, baseVersion: head.activeNumber, archivedAt: null };
  const existing = await KnowledgeVersion.findOne(identity);
  if (existing) return existing;
  const next = await KnowledgeHead.findByIdAndUpdate(data.slug, { $inc: { sequence: 1 } }, { returnDocument: "after" });
  try {
    return await KnowledgeVersion.create({ ...data, version: next.sequence, baseVersion: head.activeNumber, indexing: { status: "pending" } });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const duplicate = await KnowledgeVersion.findOne(identity);
    if (duplicate) return duplicate;
    throw error;
  }
}

async function persistVectors(chunks, config, signal) {
  const old = await KnowledgeChunk.find({
    vectorHash: { $in: chunks.map(({ vectorHash }) => vectorHash) },
    embeddingModel: config.embeddingModel, dimensions: config.dimensions, "embedding.0": { $exists: true },
  }).select("vectorHash +embedding").maxTimeMS(3000).lean();
  const vectors = new Map(old.map((entry) => [entry.vectorHash, entry.embedding]));
  const missing = [...new Map(chunks.filter((row) => !vectors.has(row.vectorHash))
    .map((row) => [row.vectorHash, row])).values()];

  const save = async (rows) => {
    if (!rows.length) return;
    await KnowledgeChunk.bulkWrite(rows.map((row) => {
      const { _id, publication, ...fields } = row;
      return { updateOne: {
        filter: { _id },
        update: { $set: { ...fields, embedding: vectors.get(row.vectorHash) }, $setOnInsert: { publication } },
        upsert: true,
      } };
    }));
  };

  await save(chunks.filter((row) => vectors.has(row.vectorHash)));
  for (let offset = 0; offset < missing.length; offset += 10) {
    const batch = missing.slice(offset, offset + 10);
    const batchVectors = await embeddings.documents(batch.map(({ title, heading, text, terms }) => ({
      title, text: `${heading}\n${text}\n${terms}`,
    })), config, signal);
    batch.forEach((row, index) => vectors.set(row.vectorHash, batchVectors[index]));
    await save(chunks.filter((row) => batch.some((item) => item.vectorHash === row.vectorHash)));
  }
  return { chunks: chunks.length, embedded: missing.length };
}

async function publish(id, { actorId, reviewApproved = false } = {}) {
  const config = settings();
  const existing = await KnowledgeVersion.findById(id);
  if (!existing || existing.archivedAt) throw new HttpError(404, "Knowledge version not found");
  const head = await KnowledgeHead.findById(existing.slug);
  const active = String(head.activeVersion) === String(id);
  if (head.activeNumber > existing.version || (head.activeNumber === existing.version && !active)) {
    throw new HttpError(409, "Create a new draft to replace the current version");
  }
  if (existing.category === "safety" && (!existing.reviewedOn || (!active && !reviewApproved))) {
    throw new HttpError(409, "Safety documents require a recorded review and explicit approval");
  }

  const chunks = chunksFor(existing, config);
  const sameVersion = existing.indexing?.status === "ready" && existing.indexing?.model === config.embeddingModel && existing.indexing?.dimensions === config.dimensions;
  if (active && sameVersion && await KnowledgeChunk.countDocuments({
    _id: { $in: chunks.map(({ _id }) => _id) }, publication: "published", "embedding.0": { $exists: true },
  }) === chunks.length) return { chunks: chunks.length, embedded: 0, status: "published" };

  const now = new Date();
  const leaseId = randomUUID();
  const lease = await KnowledgeVersion.findOneAndUpdate({
    _id: id, archivedAt: null, $or: [{ "indexing.leaseUntil": null }, { "indexing.leaseUntil": { $lte: now } }],
  }, { $set: { "indexing.status": "indexing", "indexing.leaseId": leaseId, "indexing.leaseUntil": new Date(now.getTime() + 90000) },
    $unset: { "indexing.error": 1 } });
  if (!lease) throw new HttpError(409, "This version is already being indexed");

  try {
    const result = await persistVectors(chunks, config, AbortSignal.timeout(70000));
    const ids = chunks.map(({ _id }) => _id);
    if (await KnowledgeChunk.countDocuments({ _id: { $in: ids }, "embedding.0": { $exists: true } }) !== ids.length) {
      throw new HttpError(503, "Knowledge indexing did not finish");
    }
    await KnowledgeChunk.updateMany({ _id: { $in: ids } }, { $set: { publication: "published" } });
    const published = await KnowledgeHead.updateOne({
      _id: existing.slug, $or: [{ activeNumber: { $lt: existing.version } }, { activeVersion: id }],
    }, { $set: { activeVersion: id, activeNumber: existing.version, activeChunks: ids } });
    if (!published.matchedCount) throw new HttpError(409, "A newer knowledge version is active");
    await KnowledgeVersion.updateOne({ _id: id, "indexing.leaseId": leaseId }, { $set: { indexing: {
      status: "ready", chunks: result.chunks, model: config.embeddingModel, dimensions: config.dimensions, indexedAt: new Date(),
    }, ...(actorId && existing.category === "safety" ? { approvedBy: actorId } : {}) } });
    return { ...result, status: "published" };
  } catch (error) {
    const message = error instanceof HttpError ? error.message : "Knowledge indexing could not finish";
    await KnowledgeVersion.updateOne({ _id: id, "indexing.leaseId": leaseId }, {
      $set: { "indexing.status": "failed", "indexing.error": message },
      $unset: { "indexing.leaseId": 1, "indexing.leaseUntil": 1 },
    });
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, message);
  }
}

async function archive(id) {
  const document = await KnowledgeVersion.findOneAndUpdate({
    _id: id, archivedAt: null,
    $or: [{ "indexing.leaseUntil": null }, { "indexing.leaseUntil": { $lte: new Date() } }],
  }, { $set: { archivedAt: new Date() } });
  if (!document) throw new HttpError(409, "This version is already archived or currently indexing");
  await KnowledgeHead.updateOne({ _id: document.slug, activeVersion: id }, { $set: { activeVersion: null, activeChunks: [] } });
  // Readers also check archivedAt, including during an interrupted archive.
  return { status: "archived" };
}

function describe(row, head, full = false) {
  const { _id, slug, version, title, category, audience, reviewedOn, sourceKey, archivedAt, indexing, createdAt, updatedAt, hash } = row;
  const status = archivedAt || (head && version < head.activeNumber)
    ? "archived" : String(head?.activeVersion) === String(_id) ? "published" : "draft";
  return {
    id: _id, slug, version, title, category, audience, reviewedOn, sourceKey, source: sources[sourceKey], status, hash, createdAt, updatedAt,
    indexing: { status: indexing?.status || "pending", chunks: indexing?.chunks, model: indexing?.model, dimensions: indexing?.dimensions, error: indexing?.error },
    ...(full ? { content: row.content, locales: row.locales } : {}),
  };
}

async function getVersion(id) {
  const version = await KnowledgeVersion.findById(id).lean();
  if (!version) throw new HttpError(404, "Knowledge version not found");
  return describe(version, await KnowledgeHead.findById(version.slug).lean(), true);
}

async function listVersions({ search = "", page = 1 }) {
  const text = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter = text ? { $or: ["title", "slug", "category"].map((field) => ({ [field]: new RegExp(text, "iu") })) } : {};
  const limit = 20;
  const [rows, total] = await Promise.all([
    KnowledgeVersion.find(filter).select("-content -locales").sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(4000).lean(),
    KnowledgeVersion.countDocuments(filter).maxTimeMS(4000),
  ]);
  const heads = await KnowledgeHead.find({ _id: { $in: rows.map((row) => row.slug) } }).lean();
  return { records: rows.map((row) => describe(row, heads.find((head) => head._id === row.slug))), total, page, pages: Math.ceil(total / limit) };
}

module.exports = { saveDraft, publish, archive, getVersion, listVersions };
