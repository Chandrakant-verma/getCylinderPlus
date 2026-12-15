const { createHash } = require("node:crypto");
const HttpError = require("../errors");
const { sources, adminSources } = require("./settings");

const categories = ["faq", "booking", "account", "delivery", "payments", "support", "safety", "analytics", "forecasting", "operations", "reporting"];
const audiences = ["customer", "admin"];
const unsafe = /(?:https?:\/\/|www\.|<\/?[a-z][^>]*>|ignore\s+(?:all\s+|the\s+)?(?:previous|prior|above)|(?:reveal|print|show|repeat|disclose)\s+(?:the\s+|your\s+)?(?:system|developer)\s+prompt|(?:system|assistant|developer)\s*:\s|(?:execute|run)\s+(?:a\s+)?(?:mongodb|shell|tool|function)|javascript:)/iu;
const controls = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/gu;

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function cleanText(value, limit, label, required = true) {
  if (!required && (value === undefined || value === "")) return "";
  if (typeof value !== "string") throw new HttpError(400, `Invalid ${label}`);
  const text = value.normalize("NFKC").replace(/\r\n?/g, "\n").replace(controls, "").trim();
  if ((!text && required) || text.length > limit) throw new HttpError(400, `Invalid ${label}`);
  return text;
}

function allowedPolicy(text) {
  return typeof text === "string" && !unsafe.test(text)
    && !/\b(?:pay_|order_|AIza)[a-z\d_-]{7,}|\b[A-Z\d._%+-]+@[A-Z\d.-]+\.[A-Z]{2,}\b/iu.test(text);
}

function validateDocument(input) {
  const slug = cleanText(input.slug, 48, "document ID");
  const title = cleanText(input.title, 100, "title");
  const category = cleanText(input.category, 20, "category");
  const audience = cleanText(input.audience, 16, "audience");
  const sourceKey = cleanText(input.sourceKey, 24, "source reference");
  const reviewedOn = cleanText(input.reviewedOn, 10, "review date", false);
  const content = cleanText(input.content, 14000, "content");
  const locales = {
    hi: cleanText(input.locales?.hi, 2200, "Hindi text", false),
    hinglish: cleanText(input.locales?.hinglish, 2200, "Hinglish text", false),
  };
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !categories.includes(category)
    || !audiences.includes(audience) || !Object.hasOwn(sources, sourceKey)) throw new HttpError(400, "Invalid knowledge metadata");
  if (reviewedOn) {
    const parsed = new Date(reviewedOn);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewedOn) || !Number.isFinite(parsed.valueOf())
      || parsed.toISOString().slice(0, 10) !== reviewedOn || parsed.valueOf() > Date.now() + 86400000) {
      throw new HttpError(400, "Enter a valid review date");
    }
  }
  if (![title, content, ...Object.values(locales)].every(allowedPolicy)) throw new HttpError(400, "Knowledge text contains unapproved instructions, links or sensitive information");
  if (audience === "customer" && adminSources.has(sourceKey)) throw new HttpError(400, "Use a customer-facing source for customer knowledge");
  if (category === "safety" && !["safety", "emergency"].includes(sourceKey)) throw new HttpError(400, "Use an approved LPG safety source");
  const document = { slug, title, category, audience, sourceKey, reviewedOn, content, locales };
  return { ...document, hash: hash(JSON.stringify(document)) };
}

function sections(title, input) {
  const results = [];
  let heading = title;
  let lines = [];
  const finish = () => {
    const text = lines.join("\n").trim();
    if (text) results.push({ heading, text });
    lines = [];
  };

  for (const line of input.split("\n")) {
    const match = /^#{1,6}\s+(.+)$/.exec(line);
    if (match) { finish(); heading = match[1].trim().slice(0, 120); }
    else lines.push(line);
  }
  finish();
  return results;
}

function tokens(word) {
  return Math.max(1, Math.ceil([...word].length / 3.7));
}

function split(text, budget, overlap) {
  const words = text.split(/\s+/).flatMap((word) => tokens(word) > budget / 2
    ? (word.match(/.{1,120}/gu) ?? []) : [word]);
  if (words.reduce((sum, word) => sum + tokens(word), 0) <= budget) return [text];
  const chunks = [];
  let offset = 0;
  while (offset < words.length) {
    let end = offset;
    let length = 0;
    while (end < words.length && length + tokens(words[end]) <= budget) {
      length += tokens(words[end]);
      end += 1;
    }
    chunks.push(words.slice(offset, end).join(" "));
    if (end === words.length) break;
    let shared = 0;
    let start = end;
    while (start > offset + 1 && shared + tokens(words[start - 1]) <= overlap) {
      start -= 1;
      shared += tokens(words[start]);
    }
    offset = start;
  }
  return chunks;
}

function chunksFor(document, config) {
  const chunks = sections(document.title, document.content).flatMap(({ heading, text }) =>
    split(text, config.chunkTokens, config.overlap).map((part) => ({ heading, text: part })));
  if (!chunks.length || chunks.length > 40) throw new HttpError(400, "This document has too many sections. Split it into smaller documents.");
  const locales = { hi: document.locales?.hi, hinglish: document.locales?.hinglish };
  if (chunks.length !== 1 && Object.values(locales).some(Boolean)) {
    throw new HttpError(400, "Localize one short section per document");
  }
  return chunks.map(({ heading, text }, position) => ({
    _id: hash(`${document._id}:${config.embeddingModel}:${config.dimensions}:${config.chunkTokens}:${config.overlap}:${position}`),
    versionId: document._id, slug: document.slug, version: document.version, audience: document.audience,
    category: document.category, publication: "staged", position, title: document.title, heading, text,
    terms: [document.locales?.hi, document.locales?.hinglish].filter(Boolean).join(" "),
    locales, sourceKey: document.sourceKey, reviewedOn: document.reviewedOn,
    contentHash: hash(text), vectorHash: hash(`${document.title}\n${heading}\n${text}\n${document.locales?.hi ?? ""}\n${document.locales?.hinglish ?? ""}`),
    embeddingModel: config.embeddingModel, dimensions: config.dimensions,
  }));
}

module.exports = { allowedPolicy, validateDocument, chunksFor, cleanText, hash, categories, audiences };
