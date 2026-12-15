const { routes, sources } = require("./settings");
const { statuses, followUps } = require("./prompt");
const { localeIndex } = require("./tools");
const catalog = require("../../knowledge/catalog.json");

const phrases = {
  insufficient: ["I couldn't find enough verified information to answer. You can rephrase the question or open your orders.", "जवाब देने के लिए पर्याप्त सत्यापित जानकारी नहीं मिली। सवाल दूसरे तरीके से पूछें या अपने ऑर्डर खोलें।", "Verified information kam hai. Sawaal dobara poochho ya apne orders kholo."],
  clarify: ["Which order do you mean? You can use the reference shown in your order history.", "आप किस ऑर्डर की बात कर रहे हैं? ऑर्डर हिस्ट्री में दिया रेफ़रेंस लिखें।", "Kaunsa order? Order history se reference bhejo."],
  unsupported: ["I can help with getCylinder+ booking, delivery, payments, account support and approved LPG guidance.", "मैं getCylinder+ बुकिंग, डिलीवरी, भुगतान, खाता सहायता और स्वीकृत एलपीजी मार्गदर्शन में मदद कर सकता हूँ।", "Main getCylinder+ booking, delivery, payments, account aur approved LPG guidance mein madad kar sakta hoon."],
  unavailable: ["I couldn't verify the requested information right now. Please try again shortly.", "अभी माँगी गई जानकारी सत्यापित नहीं कर सका। थोड़ी देर में फिर कोशिश करें।", "Abhi information verify nahi ho payi. Thodi der mein dobara koshish karo."],
  not_found: ["I couldn't find a matching order in your account. Check your order history or choose another reference.", "आपके खाते में ऐसा ऑर्डर नहीं मिला। ऑर्डर हिस्ट्री देखें या दूसरा रेफ़रेंस चुनें।", "Account mein matching order nahi mila. Order history dekho ya doosra reference chuno."],
  restricted: ["I can help with order and delivery questions. Keep verification codes and other private information out of this chat.", "मैं ऑर्डर और डिलीवरी से जुड़े सवालों में मदद कर सकता हूँ। सत्यापन कोड और निजी जानकारी चैट में न लिखें।", "Main order aur delivery ke sawalon mein madad kar sakta hoon. Verification codes aur private details chat mein mat likho."],
};
const questions = {
  booking: ["How do I book a cylinder?", "सिलेंडर कैसे बुक करूँ?", "Cylinder kaise book karu?"],
  tracking: ["Where is my cylinder?", "मेरा सिलेंडर कहाँ है?", "Mera cylinder kahan hai?"],
  payment: ["How does payment work?", "भुगतान कैसे होता है?", "Payment kaise hota hai?"],
  cancellation: ["What is the cancellation policy?", "ऑर्डर रद्द करने की नीति क्या है?", "Cancellation policy kya hai?"],
  orders: ["Show my recent orders", "मेरे हाल के ऑर्डर दिखाएँ", "Mere recent orders dikhao"],
  notifications: ["Where are delivery notifications?", "डिलीवरी सूचनाएँ कहाँ मिलेंगी?", "Delivery notifications kahan milti hain?"],
  safety: ["How should I handle an LPG cylinder safely?", "एलपीजी सिलेंडर को सुरक्षित तरीके से कैसे संभालूँ?", "LPG cylinder safely kaise handle karu?"],
};

const textFor = (row, locale) => (locale === "en" ? row.text : row.locales?.[locale] || row.text).slice(0, 1850);
const modelRow = (row, locale) => row.kind === "knowledge"
  ? { id: row.id, title: row.title, section: row.heading, quote: textFor(row, locale).slice(0, 1300) }
  : { id: row.id, category: row.category, facts: row.data };
function safeAction(action) {
  if (!Array.isArray(action) || !Object.hasOwn(routes, action[0])) return null;
  const [key, href] = action;
  const item = routes[key];
  const deepLink = /^\/users\/(?:track-order|orders|payment)\?order=[a-f0-9]{24}$/i;
  return href === item.href || deepLink.test(href ?? "") ? { label: item.label, href } : null;
}

function knowledgeSource(row) {
  const source = sources[row.sourceKey];
  return {
    id: row.id, kind: "knowledge", title: row.title, section: row.heading, version: row.version,
    source: source.title, href: source.href, reviewedOn: row.reviewedOn,
  };
}

function validatePlan(raw, evidence, intent) {
  if (typeof raw !== "string" || raw.length > 3200) return null;
  let plan;
  try { plan = JSON.parse(raw); } catch { return null; }
  if (!plan || typeof plan !== "object" || Object.keys(plan).length !== 3 || !statuses.includes(plan.status)
    || !Array.isArray(plan.evidenceIds) || plan.evidenceIds.length > 5
    || !Array.isArray(plan.followUps) || plan.followUps.length > 3 || !plan.followUps.every((item) => followUps.includes(item))
    || !plan.evidenceIds.every((id) => typeof id === "string" && evidence.has(id))
    || new Set(plan.evidenceIds).size !== plan.evidenceIds.length) return null;
  if (plan.status !== "grounded") return plan.evidenceIds.length ? null : plan;
  const selected = plan.evidenceIds.map((id) => evidence.get(id));
  if (!selected.length || (intent.live && !selected.some((row) => row.kind === "data"))) return null;
  if (intent.requiredTool && !selected.some((row) => row.tool === intent.requiredTool)) return null;
  return plan;
}

function plain(status, locale, options = {}) {
  return { status, answer: phrases[status][localeIndex(locale)], citations: [], followUps: [], actions: options.orders ? [routes.orders] : ["insufficient", "unavailable"].includes(status) ? [routes.support] : [] };
}

function emergency(locale) {
  const item = catalog.find(({ slug }) => slug === "lpg-emergency");
  const row = { ...item, id: "K1", heading: item.title, version: 1, text: item.content.replace(/^## .+\s+/u, "") };
  return { status: "emergency", answer: textFor(row, locale), citations: [knowledgeSource(row)], followUps: [], actions: [] };
}

function render(plan, evidence, locale) {
  const suggestions = [...new Set(plan.followUps)].map((key) => questions[key][localeIndex(locale)]);
  if (plan.status !== "grounded") return { ...plain(plan.status, locale, { orders: plan.status === "clarify" }), followUps: suggestions };
  const rows = plan.evidenceIds.map((id) => evidence.get(id));
  const citations = rows.map((row) => row.kind === "knowledge" ? knowledgeSource(row) : {
    id: row.id, kind: "data", title: row.category, source: "getCylinder+ account records",
    reference: row.reference, timestamp: row.timestamp, lastUpdated: row.lastUpdated, href: safeAction(row.action)?.href,
  });
  const suggested = { booking: "book", account: "profile", tracking: "tracking", orders: "orders", payment: "payment", receipt: "orders", tickets: "support", notifications: "notifications" };
  const actions = rows.map((row) => row.kind === "data" ? safeAction(row.action) : routes[suggested[row.sourceKey]]).filter(Boolean)
    .filter(({ href }, index, list) => index === list.findIndex((item) => item.href === href)).slice(0, 3);
  return {
    status: "grounded",
    answer: rows.map((row, index) => `${row.kind === "knowledge" ? textFor(row, locale) : row.lines[localeIndex(locale)]} [${index + 1}]`).join("\n\n"),
    citations, followUps: suggestions, actions,
  };
}

module.exports = { modelRow, validatePlan, render, plain, emergency };
