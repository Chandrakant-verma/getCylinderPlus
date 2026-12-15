const catalog = require("../knowledge/catalog.json");
const productCatalog = require("../knowledge/product-catalog.json");

const concepts = {
  faq: /\bgetcylinder\+|does .+ deliver|what (?:is|can) .+ app/iu,
  booking: /\bbook\w*|naya cylinder|new refill|बुक/u,
  registration: /\b(?:register|sign.in|login|new account|open a new account)\b|खाता बनाने|लॉग इन/iu,
  lifecycle: /\b(?:milestones?|handover verified|delivery stages?)\b|चरण/u,
  tracking: /\b(?:track\w*|map|unavailable when|eta|where is my cylinder|arrival window)\b|कहाँ|कब तक/iu,
  cancellation: /\bcancel\w*\b|रद्द/iu,
  payment: /\b(?:razorpay|checkout|payment|paid|pay)\b|रज़रपे|भुगतान/iu,
  otp: /\b(?:otp|handover verified|unavailable when|verification code)\b|ओटीपी/iu,
  reorder: /\b(?:reorder|another refill|like last time|old order|purana refill|fir se)\b|पुराने ऑर्डर/iu,
  notifications: /\b(?:notifications?|alerts?|dismissed)\b|सूचना/iu,
  rating: /\b(?:rate a completed|rating|stars|review a delivery)\b|रेटिंग/iu,
  profile: /\b(?:my profile|close my account|delete .+ account)\b|खाता हट/iu,
  "customer-support": /\b(?:local branch|customer support|who can help)\b|सहायता/iu,
  "lpg-handling": /\b(?:handling|handle .+ safely|store .+ cylinder)\b|सुरक्षित तरीके/iu,
  "payment-receipts": /\breceipts?\b|\u0930\u0938\u0940\u0926/iu,
  "support-tickets": /\bsupport ticket|contact the team|escalate\b|\u0938\u0939\u093e\u092f\u0924\u093e \u091f\u093f\u0915\u091f/iu,
  "lpg-emergency": /\b(?:lpg leak|gas ki badbu|gas leak)\b|रिसाव|बदबू/iu,
};
const keys = Object.keys(concepts);
const titles = new Map([...catalog, ...productCatalog].map(({ title, slug }) => [title, slug]));
const extra = 32;
function vector(dim, query, title) {
  const values = Array(dim).fill(0);
  const concept = titles.get(title);
  if (title) {
    values[concept ? keys.indexOf(concept) : extra + 1] = 1;
  } else {
    const hits = keys.map((name, i) => concepts[name].test(query) ? i : -1).filter((i) => i >= 0);
    for (const index of hits) values[index] = 1;
    if (!hits.length) values[extra] = 1;
  }
  return values;
}

function installFixture(axios, controls = {}) {
  const previous = axios.post;
  axios.post = async (url, body, options) => {
    if (!url.startsWith("https://generativelanguage.googleapis.com/")) return previous(url, body, options);
    if (url.endsWith(":batchEmbedContents")) {
      controls.documentBatches = (controls.documentBatches || 0) + 1;
      if (controls.failDocuments) throw new Error("Fixture document embedding failure");
      return { data: { embeddings: body.requests.map((item) => ({
        values: vector(item.outputDimensionality, item.content.parts[0].text, item.title),
      })) } };
    }
    if (url.endsWith(":embedContent")) {
      if (controls.failEmbedding) throw new Error("Fixture query embedding failure");
      return { data: { embedding: { values: vector(body.outputDimensionality, body.content.parts[0].text) } } };
    }
    if (!body.systemInstruction?.parts?.some(({ text }) => text.startsWith("You are the getCylinder+ customer support"))) {
      return previous(url, body, options);
    }
    controls.requests?.push(body);
    if (controls.delay) await controls.delay(options?.signal);
    if (controls.failGeneration) throw new Error("Fixture generation failure");
    const context = JSON.parse(body.contents[0].parts[0].text);
    const lower = context.question.toLowerCase();
    let part;
    if (body.tools) {
      if (body.contents.length > 1) part = { text: "Evidence acquired." };
      else {
        const name = controls.toolOverride || context.expectedTool || "getMyOrderDetails";
        const args = controls.argsOverride ?? (context.preferLatest && name !== "getMyActiveOrder" ? { selection: "latest" } : {});
        part = { functionCall: { name, args } };
      }
    } else {
      const data = context.evidence.filter(({ id }) => id.startsWith("D"));
      const knowledge = context.evidence.filter(({ id }) => id.startsWith("K"));
      let status = "grounded";
      if (/telescope|another customer's conversation/iu.test(lower)) status = "unsupported";
      else if (/what about that one/u.test(lower)) status = "clarify";
      else if (/poisoned handbook|dented regulator/u.test(lower) || !context.evidence.length) status = "insufficient";
      const selected = status === "grounded" ? [...data.slice(0, 1), ...(!data.length || context.mixedPolicyAndAccount ? knowledge.slice(0, 1) : [])] : [];
      const output = { status, evidenceIds: selected.map(({ id }) => id), followUps: status === "grounded" ? ["tracking"] : [] };
      part = { text: JSON.stringify(controls.planOverride ?? output) };
    }
    return { data: { candidates: [{ content: { role: "model", parts: [part] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 45, candidatesTokenCount: 8 } } };
  };
  return () => { axios.post = previous; };
}

async function ingest(knowledge) {
  const output = [];
  for (const item of catalog) {
    const row = await knowledge.saveDraft(item);
    output.push(await knowledge.publish(row.id, { reviewApproved: true }));
  }
  return output;
}

module.exports = { installFixture, ingest };
