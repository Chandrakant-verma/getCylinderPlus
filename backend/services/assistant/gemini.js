const axios = require("axios");
const { performance } = require("node:perf_hooks");
const { randomInt } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const providerMetrics = { requests: 0, retries: 0, failures: 0, rateLimited: 0, milliseconds: 0, inputTokens: 0, outputTokens: 0 };
const HttpError = require("../errors");

async function call(model, method, data, signal, timeout) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new HttpError(503, "Gemini is not configured");
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(model)) throw new HttpError(503, "Assistant configuration needs review");
  const start = performance.now();
  const allowedRetry = process.env.AI_PROVIDER_RETRIES !== "0";
  providerMetrics.requests += 1;
  try {
    for (let attempt = 0; ; attempt += 1) {
      signal?.throwIfAborted();
      try {
        const result = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}`,
          data,
          {
            headers: { "x-goog-api-key": key },
            timeout: Math.max(1, Math.floor(timeout - (performance.now() - start))),
            signal,
            maxRedirects: 0,
            maxContentLength: 2 * 1024 * 1024,
          },
        );
        return result.data;
      } catch (error) {
        signal?.throwIfAborted();
        const status = error.response?.status;
        const busy = status === 429;
        if (busy) providerMetrics.rateLimited += 1;
        const header = error.response?.headers?.["retry-after"];
        const hint = header == null ? 0 : /^\d+(?:\.\d+)?$/u.test(header) ? Number(header) * 1000 : Math.max(0, Date.parse(header) - Date.now());
        const backoff = Math.max(hint || 0, 150 + randomInt(0, 160));
        if (!attempt && allowedRetry && [429, 502, 503, 504].includes(status) && backoff <= 1400 && performance.now() - start + backoff + 350 < timeout) {
          providerMetrics.retries += 1;
          await delay(backoff, null, { signal });
          continue;
        }
        providerMetrics.failures += 1;
        throw new HttpError(busy ? 429 : 502, busy ? "Gemini is busy. Try again in a moment." : "Gemini is temporarily unavailable");
      }
    }
  } finally { providerMetrics.milliseconds += performance.now() - start; }
}

function unitVector(vector, dimension) {
  if (!Array.isArray(vector) || vector.length !== dimension || !vector.every(Number.isFinite)) {
    throw new HttpError(502, "Gemini returned an incompatible embedding");
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || norm === 0) throw new HttpError(502, "Gemini returned an unusable embedding");
  return vector.map((value) => value / norm);
}

function embeddingRequest(text, config, kind, title) {
  const isDocument = kind === "document";
  const alternate = config.embeddingModel.startsWith("gemini-embedding-2");
  const instructed = alternate
    ? (isDocument ? `title: ${title || "none"} | text: ${text}` : `task: search result | query: ${text}`) : text;
  return {
    model: `models/${config.embeddingModel}`,
    content: { parts: [{ text: instructed }] },
    outputDimensionality: config.dimensions,
    ...(!alternate ? { taskType: isDocument ? "RETRIEVAL_DOCUMENT" : "RETRIEVAL_QUERY" } : {}),
    ...(!alternate && isDocument && title ? { title } : {}),
  };
}

const embeddings = {
  async documents(items, config, signal) {
    const data = await call(config.embeddingModel, "batchEmbedContents", {
      requests: items.map(({ text, title }) => embeddingRequest(text, config, "document", title)),
    }, signal, 14000);
    if (data?.embeddings?.length !== items.length) throw new HttpError(502, "Gemini returned an incomplete embedding batch");
    return data.embeddings.map(({ values }) => unitVector(values, config.dimensions));
  },
  async query(text, config, signal) {
    const data = await call(config.embeddingModel, "embedContent", embeddingRequest(text, config, "query"), signal, 7500);
    return unitVector(data?.embedding?.values, config.dimensions);
  },
};

async function generate(request, config, signal) {
  const data = await call(config.generationModel, "generateContent", request, signal, 14000);
  const candidate = data?.candidates?.[0];
  if (!candidate?.content?.parts?.length) throw new HttpError(502, "Gemini did not return an answer");
  const usage = data.usageMetadata ?? {};
  if (Number.isSafeInteger(usage.promptTokenCount) && usage.promptTokenCount > 0) providerMetrics.inputTokens += usage.promptTokenCount;
  if (Number.isSafeInteger(usage.candidatesTokenCount) && usage.candidatesTokenCount > 0) providerMetrics.outputTokens += usage.candidatesTokenCount;
  return { content: candidate.content, finishReason: candidate.finishReason, usage };
}

module.exports = { providerMetrics, call, embeddings, generate, unitVector };
