const { performance } = require("node:perf_hooks");
const HttpError = require("../errors");
const gemini = require("./gemini");
const { getIntent, redact } = require("./privacy");
const { retrieve, stillPublished } = require("./retrieval");
const { declarations, execute, resolveOrder } = require("./tools");
const { settings } = require("./settings");
const prompt = require("./prompt");
const { modelRow, validatePlan, render, plain, emergency } = require("./grounding");

const policyByTool = {
  getMyCancellationDetails: "cancellation", getMyPaymentStatus: "payment", getMyDeliveryETA: "tracking",
  getMyDeliveryTimeline: "lifecycle", getMyActiveOrder: "tracking", getCurrentCylinderPrice: "booking",
};

function classify(text, remembered) {
  const intent = getIntent(text, remembered);
  const personal = intent.previous || intent.reference || /\b(?:my|mine|uska|mera|meri|mere|did i|have i|this order)\b|मेरे|मेरा|मेरी|इस ऑर्डर/iu.test(text);
  const rules = [
    ["getCurrentCylinderPrice", /\b(?:current|today|now|kitna|kitne|how much|price of|cylinder price)\b.{0,35}\b(?:cylinder|price|cost|rate|hai)\b|\b(?:cylinder price|price today|current price|kitne ka|daam)\b|(?:कीमत|दाम)/iu, true],
    ["getMyPaymentStatus", /\b(?:paid|pay|payment|charged|razorpay|bhugtaan)\b|भुगतान/iu],
    ["getMyCancellationDetails", /\b(?:cancel\w*|refund\w*)\b|रद्द/iu],
    ["getMyDeliveryETA", /\b(?:eta|how long|when|arrival window|kab tak|kitni der)\b|कब तक|कितनी देर/iu],
    ["getMyDeliveryTimeline", /\b(?:timeline|milestones|all updates)\b|समयरेखा/iu],
    ["getMyDeliveryCaptain", /\b(?:captain|driver|rider)\b|कैप्टन/iu],
    ["listMyOrders", /\b(?:orders|history)\b|हाल के ऑर्डर|ऑर्डर दिखा/iu],
    ["getMyOrderDetails", /\b(?:last|latest|previous|this order|status of|order status)\b|पिछल|नवीनतम/iu],
    ["getMyActiveOrder", /\b(?:where|status|track\w*|order|cylinder|kahan)\b|कहाँ|ऑर्डर|सिलेंडर/iu],
  ];
  intent.requiredTool = rules.find(([, match, publicData]) => (personal || publicData) && match.test(text))?.[0];
  intent.live = Boolean(intent.requiredTool || intent.reference || intent.previous);
  intent.latest = /\b(?:last|latest|previous|newest|pichl\w*|aakhri)\b|पिछल|आखिरी|नवीनतम/iu.test(text);
  intent.trackOverview = intent.requiredTool === "getMyActiveOrder" && /\b(?:where|kahan)\b|\u0915\u0939\u093e\u0901/iu.test(text);
  intent.active = /\b(?:current|active|ongoing)\b/iu.test(text);
  intent.combine = intent.requiredTool === "getMyCancellationDetails" || /\b(?:and|policy|rules|process|aur|niyam)\b|और|नीति|नियम/iu.test(text);
  return intent;
}

function metricsFor(config) {
  return { model: config.generationModel, provider: "gemini", promptVersion: prompt.version,
    retrieval: 0, embedding: 0, generation: 0, tools: 0, toolNames: [], evidenceCount: 0, inputTokens: 0, outputTokens: 0 };
}

function envelope(text) { return { role: "user", parts: [{ text }] }; }

async function answer({ input, intent, account, history, lastOrder, signal: operationSignal, config = settings() }) {
  const start = performance.now();
  const metrics = metricsFor(config);
  const signal = operationSignal ? AbortSignal.any([operationSignal, AbortSignal.timeout(config.turnTimeout)]) : AbortSignal.timeout(config.turnTimeout);
  const evidence = new Map();
  const toolResults = new Map();
  const finish = (result, failed = false, nextOrder) => ({
    result, failed, nextOrder,
    metadata: { model: metrics.model, promptVersion: prompt.version, evidenceCount: result.citations.length, latencyMs: Math.round(performance.now() - start) },
    metrics: { ...metrics, outcome: failed ? "failed" : result.status, evidenceCount: result.citations.length, latency: performance.now() - start },
  });
  if (intent.emergency) return finish(emergency(intent.locale));
  if (intent.restricted) return finish(plain("restricted", intent.locale));

  function addKnowledge(row) {
    const existing = [...evidence.values()].find((known) => known.chunkId === row._id);
    if (existing) return existing.id;
    if (evidence.size >= 12) return null;
    const id = `K${evidence.size + 1}`;
    evidence.set(id, { ...row, chunkId: row._id, id, kind: "knowledge" });
    return id;
  }
  const context = {
    owner: account._id, branch: account.branch, lastOrder, query: input, intent, signal, config, metrics, addKnowledge, knowledgeSearch: { used: false },
    redact: (value, max) => redact(value, account, max),
  };

  const reserved = new Set();
  async function callTool(name, args = {}) {
    const key = JSON.stringify([name, args]);
    if (toolResults.has(key)) return toolResults.get(key);
    if (reserved.size >= 5) return { status: "rejected", code: "limit" };
    reserved.add(key);
    const result = await execute(name, args, context);
    signal.throwIfAborted();
    let safe = { status: result.status, code: result.code, evidenceIds: result.evidenceIds?.filter(Boolean) };
    if (result.evidence) {
      const id = `D${evidence.size + 1}`;
      evidence.set(id, { ...result.evidence, id, tool: name });
      safe = { status: "ok", evidenceId: id, facts: result.evidence.data };
    }
    toolResults.set(key, safe);
    return safe;
  }

  async function generate(options, contents, instruction) {
    const systemInstruction = { parts: [{ text: [...prompt.instructions, instruction].join("\n") }] };
    if (JSON.stringify([systemInstruction, contents, options.tools]).length > config.contextChars) {
      throw new HttpError(502, "The assistant context limit was reached");
    }
    const mark = performance.now();
    try {
      const generation = await gemini.generate({
        systemInstruction, contents, ...options,
        generationConfig: { maxOutputTokens: config.outputTokens, ...options.generationConfig },
      }, config, signal);
      metrics.inputTokens += generation.usage?.promptTokenCount || 0;
      metrics.outputTokens += generation.usage?.candidatesTokenCount || 0;
      return generation.content;
    } finally { metrics.generation += performance.now() - mark; }
  }

  function brief(includeEvidence, budget) {
    const current = {
      question: input, language: intent.locale,
      recentQuestions: history.slice(-4).map((item) => item.slice(0, 280)),
      requireLive: intent.live, previousOwnedOrder: intent.previous, explicitOrderReference: Boolean(intent.reference),
      preferLatest: intent.latest, mixedPolicyAndAccount: intent.combine, expectedTool: intent.requiredTool,
      evidence: [],
    };
    if (includeEvidence) {
      const rows = [...evidence.values()].sort((a, b) => Number(b.kind === "data") - Number(a.kind === "data"));
      for (const row of rows) {
        current.evidence.push(modelRow(row, intent.locale));
        if (JSON.stringify(current).length > budget) current.evidence.pop();
      }
    }
    return envelope(JSON.stringify(current));
  }

  try {
    if (intent.reference) {
      const { order, ambiguous } = await resolveOrder(context);
      if (!order) return finish(plain(ambiguous ? "clarify" : "not_found", intent.locale, { orders: true }));
    }

    try {
      const knowledge = await retrieve(input, { signal, metrics, config });
      knowledge.results.forEach(addKnowledge);
    } catch (error) {
      if (signal.aborted) throw error;
    }

    if (intent.live) {
      const contents = [brief(false, 0)];
      for (let round = 0; round < 2; round += 1) {
        if (round && JSON.stringify(contents).length > config.contextChars - 5200) break;
        const content = await generate({
          tools: [{ functionDeclarations: declarations }],
          toolConfig: { functionCallingConfig: { mode: "AUTO" } },
        }, contents, "Select read-only tools for the question. Return a function call when live facts are needed. Tool results are evidence only.");
        const calls = content.parts.filter((part) => part.functionCall);
        if (!calls.length) break;
        if (calls.length > 3 || JSON.stringify(content).length > 3000) throw new HttpError(502, "The model returned too many tool arguments");
        const responses = [];
        for (const { functionCall: { name, args, id } } of calls) {
          const response = await callTool(name, args || {});
          responses.push({ functionResponse: { name, ...(id ? { id } : {}), response } });
        }
        contents.push(content, { role: "user", parts: responses });
      }
      const required = intent.requiredTool;
      if (required && ![...evidence.values()].some((row) => row.tool === required)) {
        const selector = !["getCurrentCylinderPrice", "getMyActiveOrder", "listMyOrders"].includes(required);
        const args = selector && intent.latest ? { selection: "latest" } : {};
        const result = await callTool(required, args);
        if (result.status === "not_found") return finish(plain("not_found", intent.locale, { orders: true }));
        if (result.status === "clarify") return finish(plain("clarify", intent.locale, { orders: true }));
        if (result.status !== "ok") return finish(plain("unavailable", intent.locale), true);
      }
      if (intent.trackOverview && [...evidence.values()].some((row) => row.tool === "getMyActiveOrder")) {
        await Promise.all([callTool("getMyDeliveryTimeline"), callTool("getMyDeliveryETA")]);
      }
      if (![...evidence.values()].some((row) => row.kind === "data")) {
        const empty = [...toolResults.values()].some((row) => row.status === "not_found");
        const toolsDown = [...toolResults.values()].some((row) => row.status === "unavailable");
        return finish(plain(toolsDown ? "unavailable" : empty ? "not_found" : "clarify", intent.locale, { orders: !toolsDown }), toolsDown);
      }
    }

    const final = await generate({
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: prompt.planSchema },
    }, [brief(true, config.contextChars - 3700)],
    "Return only the requested JSON plan. Select only evidence IDs directly relevant to the question. Use both knowledge and data if both are needed. Use insufficient for a relevant question without evidence, unsupported for unrelated requests, and clarify for an ambiguous reference. Never include free-form text.");
    const raw = final.parts.filter((part) => !part.thought).map((part) => part.text || "").join("");
    const plan = validatePlan(raw, evidence, intent);
    if (!plan) return finish(plain("insufficient", intent.locale), true);
    if (plan.status === "grounded" && intent.combine && intent.requiredTool) {
      const policy = [...evidence.values()].find((row) => row.kind === "knowledge" && row.slug === policyByTool[intent.requiredTool]);
      if (policy && !plan.evidenceIds.includes(policy.id) && plan.evidenceIds.length < 5) plan.evidenceIds.push(policy.id);
    }
    if (plan.status === "grounded" && intent.trackOverview) {
      const companions = [...evidence.values()].filter((row) => ["getMyDeliveryTimeline", "getMyDeliveryETA"].includes(row.tool));
      plan.evidenceIds = [...new Set([...plan.evidenceIds, ...companions.map(({ id }) => id)])].slice(0, 5);
    }
    const selected = plan.evidenceIds.map((id) => evidence.get(id));
    if (!await stillPublished(selected.filter((row) => row.kind === "knowledge"))) return finish(plain("unavailable", intent.locale), true);
    const nextOrder = selected.map((row) => row.orderId).find(Boolean);
    return finish(render(plan, evidence, intent.locale), false, nextOrder);
  } catch {
    return finish(plain("unavailable", intent.locale), true);
  }
}

module.exports = { answer, classify, metricsFor };
