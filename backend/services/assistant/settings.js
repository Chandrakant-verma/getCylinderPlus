const HttpError = require("../errors");

const emergencySource = { title: "PMUY LPG Safety Pledge", href: "https://www.pmuy.gov.in/Safety_Pledge.aspx" };
const sources = Object.freeze({
  booking: { title: "getCylinder+ booking workflow", href: "/users/home" },
  account: { title: "getCylinder+ customer portal", href: "/users/profile" },
  tracking: { title: "getCylinder+ delivery workflow", href: "/users/track-order" },
  orders: { title: "getCylinder+ order history", href: "/users/orders" },
  payment: { title: "getCylinder+ payment workflow", href: "/users/payment" },
  notifications: { title: "getCylinder+ notifications", href: "/users/notifications" },
  support: { title: "getCylinder+ support information", href: "/" },
  receipt: { title: "getCylinder+ payment receipts", href: "/users/orders" },
  tickets: { title: "getCylinder+ support tickets", href: "/users/support?create=1" },
  safety: { title: "Government of India LPG consumer guidance", href: "https://www.pmuy.gov.in/docs/Consumer_Guidance.pdf" },
  emergency: emergencySource,
  businessMetrics: { title: "getCylinder+ metric definitions", href: "/admins/analyze" },
  businessOrders: { title: "getCylinder+ delivery operations", href: "/admins/ordersList" },
  businessBranches: { title: "getCylinder+ branch and pricing workflows", href: "/admins/branches" },
  businessInventory: { title: "getCylinder+ inventory management", href: "/admins/inventory" },
  businessAudit: { title: "getCylinder+ audit history", href: "/admins/audit" },
});

function number(name, fallback, min, max) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max || (!name.endsWith("_MIN_SCORE") && !Number.isInteger(value))) {
    throw new HttpError(503, "Assistant configuration needs review");
  }
  return value;
}

function settings() {
  const backend = process.env.AI_VECTOR_BACKEND || "local";
  const generationModel = process.env.GEMINI_ASSISTANT_MODEL || "gemini-3.5-flash-lite";
  const embeddingModel = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
  const index = process.env.AI_ATLAS_VECTOR_INDEX || "assistant_vector";
  if (!["local", "atlas"].includes(backend) || ![generationModel, embeddingModel, index].every((name) => /^[a-zA-Z0-9._-]{1,100}$/.test(name))) {
    throw new HttpError(503, "Assistant configuration needs review");
  }
  return {
    backend, generationModel, embeddingModel, index,
    dimensions: number("AI_EMBEDDING_DIMENSIONS", 768, 128, 3072),
    chunkTokens: number("AI_CHUNK_TOKENS", 380, 160, 500),
    overlap: number("AI_CHUNK_OVERLAP", 65, 0, 100),
    localLimit: number("AI_LOCAL_VECTOR_LIMIT", 700, 20, 1500),
    semanticLimit: number("AI_SEMANTIC_CANDIDATES", 12, 1, 30),
    lexicalLimit: number("AI_LEXICAL_CANDIDATES", 12, 1, 30),
    resultLimit: number("AI_RETRIEVAL_LIMIT", 5, 1, 8),
    minimumCosine: number("AI_SEMANTIC_MIN_SCORE", 0.48, 0, 1),
    minimumTextScore: number("AI_LEXICAL_MIN_SCORE", 0.5, 0.1, 10),
    contextChars: number("AI_CONTEXT_CHARS", 14000, 5000, 18000),
    outputTokens: number("AI_OUTPUT_TOKENS", 768, 256, 2048),
    turnTimeout: 35000,
  };
}

const routes = Object.freeze({
  book: { label: "Open booking", href: "/users/home" },
  tracking: { label: "Track delivery", href: "/users/track-order" },
  orders: { label: "View your orders", href: "/users/orders" },
  payment: { label: "Open checkout", href: "/users/payment" },
  notifications: { label: "Open notifications", href: "/users/notifications" },
  profile: { label: "Open profile", href: "/users/profile" },
  support: { label: "Contact customer support", href: "/users/support?create=1" },
});

const adminSources = new Set(["businessMetrics", "businessOrders", "businessBranches", "businessAudit", "businessInventory"]);

module.exports = { settings, sources, routes, adminSources };
