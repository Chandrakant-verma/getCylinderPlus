const { Schema, model } = require("mongoose");

const KnowledgeHead = model("AssistantKnowledgeHead", new Schema({
  _id: String,
  sequence: { type: Number, default: 0 },
  activeVersion: { type: Schema.Types.ObjectId, default: null },
  activeNumber: { type: Number, default: 0 },
  activeChunks: [String],
}, { timestamps: true }));
KnowledgeHead.schema.index({ activeVersion: 1 });

const KnowledgeVersion = model("AssistantKnowledgeVersion", new Schema({
  slug: { type: String, required: true },
  version: { type: Number, required: true },
  baseVersion: Number,
  title: String,
  category: String,
  audience: String,
  sourceKey: String,
  reviewedOn: String,
  approvedBy: Schema.Types.ObjectId,
  content: String,
  locales: { hi: String, hinglish: String },
  hash: String,
  archivedAt: { type: Date, default: null },
  indexing: {
    status: String, chunks: Number, model: String, dimensions: Number, error: String,
    leaseId: String, leaseUntil: Date, indexedAt: Date,
  },
}, { timestamps: true }));
KnowledgeVersion.schema.index({ slug: 1, version: -1 }, { unique: true });
KnowledgeVersion.schema.index({ slug: 1, hash: 1, baseVersion: 1 }, { unique: true, partialFilterExpression: { archivedAt: null } });
KnowledgeVersion.schema.index({ updatedAt: -1, _id: -1 });

const KnowledgeChunk = model("AssistantKnowledgeChunk", new Schema({
  _id: String,
  versionId: Schema.Types.ObjectId,
  slug: String,
  version: Number,
  audience: String,
  publication: String,
  position: Number,
  title: String,
  category: String,
  heading: String,
  text: String,
  terms: String,
  locales: { hi: String, hinglish: String },
  sourceKey: String,
  reviewedOn: String,
  contentHash: String,
  vectorHash: String,
  embeddingModel: String,
  dimensions: Number,
  embedding: { type: [Number], default: undefined, select: false },
}, { timestamps: true }));
KnowledgeChunk.schema.index({ title: "text", heading: "text", terms: "text", text: "text" }, {
  default_language: "none", weights: { title: 5, heading: 5, terms: 4, text: 1 },
});
KnowledgeChunk.schema.index({ versionId: 1, embeddingModel: 1, dimensions: 1, publication: 1 });
KnowledgeChunk.schema.index({ vectorHash: 1, embeddingModel: 1, dimensions: 1 });

const turn = new Schema({
  _id: String,
  input: String,
  intent: { type: Schema.Types.Mixed },
  metadata: { type: Schema.Types.Mixed },
  createdAt: Date,
  finishedAt: Date,
  status: { type: String, enum: ["pending", "completed", "failed", "stopped"] },
  result: Schema.Types.Mixed,
  error: String,
  feedback: { value: String, at: Date },
}, { _id: false });

function conversationSchema() {
  const schema = new Schema({
  owner: { type: Schema.Types.ObjectId, required: true },
  title: String,
  scopeKey: String,
  messageCount: { type: Number, default: 0 },
  turns: { type: [turn], default: [] },
  active: { turnId: String, leaseId: String, until: Date },
  lastOrder: Schema.Types.ObjectId,
  expiresAt: { type: Date, expires: 0 },
  }, { timestamps: true });
  schema.index({ owner: 1, updatedAt: -1, _id: -1 });
  return schema;
}
const Conversation = model("AssistantConversation", conversationSchema());
const AdminConversation = model("IntelligenceConversation", conversationSchema());

const AiRun = model("AssistantRun", new Schema({
  role: String, outcome: String, model: String, provider: String, promptVersion: String,
  latency: Number, retrieval: Number, embedding: Number, generation: Number, tools: Number,
  toolNames: [String], evidenceCount: Number, inputTokens: Number, outputTokens: Number,
  createdAt: { type: Date, default: Date.now, expires: 2592000 },
}));

AiRun.schema.index({ role: 1, createdAt: -1 });

const AiQuota = model("AssistantQuota", new Schema({
  _id: String, count: Number, expiresAt: { type: Date, expires: 0 },
}));

const models = [KnowledgeHead, KnowledgeVersion, KnowledgeChunk, Conversation, AdminConversation, AiRun, AiQuota];

module.exports = {
  KnowledgeHead, KnowledgeVersion, KnowledgeChunk, Conversation, AdminConversation, AiRun, AiQuota,
  ensureAssistantIndexes: () => Promise.all(models.map((collection) => collection.createIndexes())),
};
