const { performance } = require("node:perf_hooks");
const { KnowledgeHead, KnowledgeVersion, KnowledgeChunk } = require("../../models/assistant.models");
const HttpError = require("../errors");
const { embeddings } = require("./gemini");
const { settings, sources, adminSources } = require("./settings");
const { allowedPolicy, hash } = require("./content");

const publicCache = new Map();
const stop = new Set(["what", "is", "how", "can", "the", "when", "does", "my", "your", "for", "of", "to", "a", "i", "do", "with", "please", "me", "hai", "kya", "kaise", "ko", "ke", "ki", "ka", "aur", "se", "mera", "meri"]);
const aliases = {
  refill: "booking reorder", book: "booking", repurchase: "reorder", paid: "payment", charge: "payment",
  cancel: "cancellation", login: "sign in", signin: "sign", forgot: "password", message: "notifications",
  handover: "OTP", code: "OTP", reviews: "rating", delete: "account", help: "support",
  "रद्द": "cancellation", "बुकिंग": "booking", "भुगतान": "payment", "आदेश": "order tracking",
  "कहाँ": "tracking", "कीमत": "price", "गैस": "LPG", "रिसाव": "safety leak", "सूचना": "notifications",
};

function words(text) {
  return text.normalize("NFKC").toLocaleLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function exactTerms(text) {
  const tokens = words(text).filter((token) => token.length >= 2 && !stop.has(token));
  return [...new Set(tokens.flatMap((token) => [token, ...(aliases[token]?.split(" ") ?? [])]))].slice(0, 22).join(" ");
}

async function allowedChunks(audience) {
  const heads = await KnowledgeHead.find({ activeVersion: { $ne: null } }).limit(257).select("activeVersion activeChunks").maxTimeMS(3000).lean();
  if (heads.length > 256) throw new HttpError(503, "The knowledge catalog exceeds the configured retrieval boundary");
  const versions = await KnowledgeVersion.find({
    _id: { $in: heads.map(({ activeVersion }) => activeVersion) }, archivedAt: null, audience,
  }).select("_id").maxTimeMS(3000).lean();
  const permitted = new Set(versions.map(({ _id }) => String(_id)));
  return new Map(heads.filter(({ activeVersion }) => permitted.has(String(activeVersion)))
    .flatMap(({ activeVersion, activeChunks }) => (activeChunks ?? []).map((id) => [id, activeVersion])));
}

const fields = "_id slug position version versionId audience publication title heading text locales sourceKey reviewedOn contentHash";

async function lexical(query, filter, config) {
  const terms = exactTerms(query);
  if (!terms) return [];
  return KnowledgeChunk.find({
    ...filter, $text: { $search: terms },
  }).select(fields).select({ score: { $meta: "textScore" } }).sort({ score: { $meta: "textScore" }, slug: 1, position: 1, _id: 1 })
    .limit(config.lexicalLimit).maxTimeMS(3500).lean();
}

function stableOrder(a, b) {
  return String(a.slug ?? "").localeCompare(String(b.slug ?? "")) || (a.position ?? 0) - (b.position ?? 0) || a._id.localeCompare(b._id);
}

async function semantic(vector, filter, config) {
  if (config.backend === "atlas") {
    return KnowledgeChunk.aggregate([
      { $vectorSearch: {
        index: config.index, path: "embedding", queryVector: vector, filter,
        limit: config.semanticLimit, numCandidates: Math.min(600, config.semanticLimit * 20),
      } },
      { $project: Object.fromEntries([...fields.split(" ").map((field) => [field, 1]), ["score", { $meta: "vectorSearchScore" }]]) },
    ]).option({ maxTimeMS: 4500 }).then((result) => result.map((row) => ({ ...row, score: row.score * 2 - 1 }))
      .sort((a, b) => b.score - a.score || stableOrder(a, b)));
  }

  const rows = await KnowledgeChunk.find(filter).select(fields).select("+embedding")
    .sort({ _id: 1 }).limit(config.localLimit + 1).maxTimeMS(4000).lean();
  if (rows.length > config.localLimit) throw new HttpError(503, "The standalone vector catalog is full. Use Atlas or narrow the published catalog.");
  const scored = rows.flatMap(({ embedding, ...row }) => embedding?.length === vector.length
    ? [{ ...row, score: embedding.reduce((sum, item, i) => sum + item * vector[i], 0) }] : []);
  return scored.sort((a, b) => b.score - a.score || stableOrder(a, b)).slice(0, config.semanticLimit);
}

function allowed(row, ids, audience) {
  return row.audience === audience && (audience === "admin" || !adminSources.has(row.sourceKey)) && row.publication === "published" && ids.has(row._id)
    && Object.hasOwn(sources, row.sourceKey) && [row.title, row.heading, row.text, ...Object.values(row.locales ?? {})].filter(Boolean).every(allowedPolicy);
}

function similar(a, b) {
  if (a.slug !== b.slug) return false;
  const left = new Set(words(a.text));
  const right = new Set(words(b.text));
  const shared = [...left].filter((key) => right.has(key)).length;
  return shared >= 8 && shared / Math.min(left.size, right.size) >= 0.78;
}

function fuse(semanticRows, lexicalRows, limit) {
  const ranks = new Map();
  for (const results of [semanticRows, lexicalRows]) {
    results.forEach((row, index) => {
      const existing = ranks.get(row._id);
      ranks.set(row._id, { row, rank: (existing?.rank ?? 0) + 1 / (40 + index + 1) });
    });
  }
  const results = [];
  for (const { row } of [...ranks.values()].sort((a, b) => b.rank - a.rank || stableOrder(a.row, b.row))) {
    if (results.some((other) => other.contentHash === row.contentHash || similar(other, row))) continue;
    results.push(row);
    if (results.length >= limit) break;
  }
  return results;
}

function canCache(query) {
  return /^[\p{L}\p{M}\s?!.,-]{8,130}$/u.test(query)
    && !/\b(my|mine|our|me|mere|meri|mera|hamara|naam)\b|मेरा|मेरी|मेरे/u.test(query.toLowerCase());
}

function compactMatches(query, fused, semantic) {
  const [lead, nearby] = semantic;
  const compound = /\b(?:and|also|versus|or|during|before|after|aur)\b|\u0914\u0930/iu.test(query);
  if (!lead || compound || lead.score < 0.72 || (nearby && lead.score - nearby.score < 0.18) || fused[0]?._id !== lead._id) return fused;
  const terms = new Set(words(exactTerms(query)));
  const similarIds = new Set(semantic.filter(({ score }) => lead.score - score <= 0.26).map(({ _id }) => _id));
  return fused.filter((row, index) => index < 2 || similarIds.has(row._id)
    || words(`${row.title} ${row.heading}`).filter((term) => terms.has(term)).some((_, i) => i > 0));
}

async function retrieveAudience(query, { signal, metrics, config = settings(), cache = true } = {}, audience) {
  const start = performance.now();
  const eligible = await allowedChunks(audience);
  if (!eligible.size) return { semantic: [], lexical: [], results: [], degraded: false };
  const ids = [...eligible.keys()].sort();
  const key = cache && canCache(query) ? hash(JSON.stringify([audience, query, ids, config])) : null;
  const cached = key && publicCache.get(key);
  if (cached && cached.until > Date.now()) {
    if (metrics) metrics.retrieval += performance.now() - start;
    return cached.result;
  }
  const filter = {
    _id: { $in: ids }, audience, publication: "published",
    embeddingModel: config.embeddingModel, dimensions: config.dimensions,
  };

  const embedAndSearch = async () => {
    const mark = performance.now();
    let vector;
    try { vector = await embeddings.query(query, config, signal); }
    finally { if (metrics) metrics.embedding += performance.now() - mark; }
    return semantic(vector, filter, config);
  };
  const [vector, text] = await Promise.allSettled([embedAndSearch(), lexical(query, filter, config)]);
  if (signal?.aborted) throw signal.reason;
  const refreshed = await allowedChunks(audience);
  const semanticRows = (vector.value ?? []).filter((row) => row.score >= config.minimumCosine && allowed(row, refreshed, audience));
  const lexicalRows = (text.value ?? []).filter((row) => row.score >= config.minimumTextScore && allowed(row, refreshed, audience));
  const limit = audience === "admin" && semanticRows.length > 0 ? Math.min(config.resultLimit, Math.max(2, semanticRows.length + 1)) : config.resultLimit;
  const baseline = fuse(semanticRows, lexicalRows, limit);
  const result = {
    semantic: semanticRows, lexical: lexicalRows, baseline, results: compactMatches(query, baseline, semanticRows),
    degraded: vector.status === "rejected" || text.status === "rejected",
  };
  if (metrics) metrics.retrieval += performance.now() - start;
  if (key && !result.degraded) {
    if (publicCache.size >= 80) publicCache.delete(publicCache.keys().next().value);
    publicCache.set(key, { result, until: Date.now() + 120000 });
  }
  return result;
}

function atlasDefinition(config = settings()) {
  return {
    name: config.index, type: "vectorSearch", definition: {
      fields: [
        { type: "vector", path: "embedding", numDimensions: config.dimensions, similarity: "cosine" },
        ...["_id", "audience", "publication", "embeddingModel", "dimensions"].map((path) => ({ path, type: "filter" })),
      ],
    },
  };
}

async function stillPublished(chunks, audience = "customer") {
  if (!chunks.length) return true;
  const eligible = await allowedChunks(audience);
  return chunks.every((row) => eligible.has(row.chunkId));
}

const retrieve = (query, opts) => retrieveAudience(query, opts, "customer");
const retrieveBusiness = (query, opts) => retrieveAudience(query, { ...opts, cache: false }, "admin");
module.exports = { retrieve, retrieveBusiness, compactMatches, fuse, exactTerms, atlasDefinition, stillPublished };
