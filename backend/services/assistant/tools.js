const mongoose = require("mongoose");
const { performance } = require("node:perf_hooks");
const Order = require("../../models/order.model");
const { visible } = require("../order-visibility");
const Branch = require("../../models/branch.model");
const { getCylinder, toPaise } = require("../pricing.service");
const { currentStage, publicHistory } = require("../delivery.service");
const { snapshot } = require("../live-tracking.service");
const { retrieve } = require("./retrieval");

const families = {
  getCurrentCylinderPrice: ["Read the currently published INR price and branch availability.", {}],
  getMyActiveOrder: ["Read the current active order and whether the customer can cancel.", {}],
  listMyOrders: ["Read a bounded page of the signed-in customer's recent orders.", {
    page: { type: "INTEGER", minimum: 1, maximum: 8 },
    limit: { type: "INTEGER", minimum: 1, maximum: 5 },
    status: { type: "STRING", enum: ["pending", "reached", "delivered", "cancelled"] },
  }],
  getMyOrderDetails: ["Read an order summary by owned order reference or selection.", "selector"],
  getMyDeliveryTimeline: ["Read actual persisted milestone timestamps.", "selector"],
  getMyDeliveryETA: ["Read the current estimated window and freshness, without coordinates.", "selector"],
  getMyPaymentStatus: ["Read server-confirmed payment status and safe amount.", "selector"],
  getMyCancellationDetails: ["Read cancellation eligibility or recorded cancellation reason.", "selector"],
  getMyDeliveryCaptain: ["Read whether a captain is assigned and the current delivery milestone.", "selector"],
  searchKnowledgeBase: ["Read approved knowledge for a short search query.", { query: { type: "STRING", maxLength: 240 } }],
};

const selectorFields = {
  selection: { type: "STRING", enum: ["active", "latest", "previous"] },
  orderReference: { type: "STRING", maxLength: 24, description: "An explicit order ID or short # reference supplied by the customer." },
};
const declarations = Object.entries(families).map(([name, [description, fields]]) => ({
  name, description,
  parameters: { type: "OBJECT", properties: fields === "selector" ? selectorFields : fields, ...(name === "searchKnowledgeBase" ? { required: ["query"] } : {}) },
}));
const stages = {
  ORDER_PLACED: ["Order placed", "ऑर्डर किया गया", "Order place hua"],
  ORDER_CONFIRMED: ["Order confirmed", "ऑर्डर की पुष्टि हुई", "Order confirm hua"],
  CAPTAIN_ASSIGNED: ["Captain assigned", "कैप्टन नियुक्त है", "Captain assign hua"],
  OUT_FOR_DELIVERY: ["Out for delivery", "डिलीवरी के लिए रवाना", "Delivery ke liye nikal chuka hai"],
  ARRIVING_SOON: ["Arriving soon", "जल्द पहुँच रहा है", "Jald pahunch raha hai"],
  HANDOVER_VERIFIED: ["Handover verified", "हैंडओवर सत्यापित है", "Handover verify hua"],
  DELIVERED: ["Delivered", "डिलीवरी पूरी हुई", "Delivery poori hui"],
  CANCELLED: ["Cancelled", "रद्द किया गया", "Cancel ho gaya"],
};
const reasons = {
  changed_mind: ["Changed mind", "इरादा बदल गया", "Mann badal gaya"],
  delivery_delay: ["Delivery delay", "डिलीवरी में देरी", "Delivery delay"],
  incorrect_details: ["Incorrect booking details", "बुकिंग की जानकारी गलत थी", "Booking details galat thi"],
  other: ["Other", "अन्य", "Other"],
};
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const ref = (order) => `#${String(order._id).slice(-7).toUpperCase()}`;
const instant = (value) => value && Number.isFinite(new Date(value).valueOf()) ? `${date.format(new Date(value))} IST` : "";
const localeIndex = (language) => language === "hi" ? 1 : language === "hinglish" ? 2 : 0;

function validate(name, args) {
  const definition = Object.hasOwn(families, name) ? families[name] : null;
  if (!definition) return "unknown_tool";
  if (args === null || typeof args !== "object" || Array.isArray(args)) return "invalid_arguments";
  const properties = definition[1] === "selector" ? selectorFields : definition[1];
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key)) return "invalid_arguments";
    const rule = properties[key];
    if (rule.enum && !rule.enum.includes(value)) return "invalid_arguments";
    if (rule.type === "STRING" && (typeof value !== "string" || value.length > (rule.maxLength ?? 24))) return "invalid_arguments";
    if (rule.type === "INTEGER" && (!Number.isInteger(value) || value < rule.minimum || value > rule.maximum)) return "invalid_arguments";
  }
  if (args.orderReference && !/^(?:#[a-f\d]{7}|[a-f\d]{24})$/i.test(args.orderReference)) return "invalid_arguments";
  if (name === "searchKnowledgeBase" && (typeof args.query !== "string" || args.query.trim().length < 3)) return "invalid_arguments";
  return null;
}

function orderQuery(owner, extra = {}) {
  return Order.findOne({ deliveryStatus: visible, ...extra, user: owner }).select("deliveryStage deliveryStatus paymentStatus paidAt deliveredAt startedAt assignedAt captain createdAt updatedAt totalAmount cancellation +events +tracking").maxTimeMS(2200).lean();
}

async function activeOrder(owner) {
  return await orderQuery(owner, { deliveryStatus: "reached", paymentStatus: "pending" }).sort({ createdAt: -1, _id: -1 })
    ?? await orderQuery(owner, { deliveryStatus: "pending", paymentStatus: "pending" }).sort({ createdAt: -1, _id: -1 });
}

async function resolveOrder(context, args = {}, defaultSelection = "active") {
  const { owner, intent, lastOrder } = context;
  const reference = intent.reference;
  if (reference) {
    if (!reference.startsWith("#")) return { order: await orderQuery(owner, { _id: reference }) };
    const matches = await Order.find({
      user: owner, deliveryStatus: visible, $expr: { $regexMatch: { input: { $toString: "$_id" }, regex: `${reference.slice(1).toLowerCase()}$` } },
    }).select("_id").limit(2).maxTimeMS(2200).lean();
    if (matches.length > 1) return { ambiguous: true };
    return { order: matches[0] && await orderQuery(owner, { _id: matches[0]._id }) };
  }
  const selection = intent.previous ? "previous" : intent.latest ? "latest" : intent.active ? "active" : args.selection || defaultSelection;
  if (selection === "previous") return { order: lastOrder && await orderQuery(owner, { _id: lastOrder }) };
  if (selection === "latest") return { order: await orderQuery(owner).sort({ createdAt: -1, _id: -1 }) };
  return { order: await activeOrder(owner) };
}

function paymentLink(order) {
  return order.deliveryStatus === "reached" && order.paymentStatus === "pending"
    ? ["payment", `/users/payment?order=${order._id}`]
    : ["orders", `/users/orders?order=${order._id}`];
}

function evidence(category, order, data, action, lines) {
  return {
    kind: "data", category, data, orderId: order?._id,
    reference: order ? ref(order) : undefined, lastUpdated: data.lastUpdated,
    timestamp: data.calculatedAt ?? data.paidAt ?? data.timestamp ?? data.lastUpdated,
    action, lines,
  };
}

function describeOrder(name, order) {
  const milestone = currentStage(order);
  const ordered = ref(order);
  const lastUpdated = order.updatedAt;
  const track = ["tracking", `/users/track-order?order=${order._id}`];
  const payment = paymentLink(order);
  const canCancel = order.deliveryStatus === "pending" && order.paymentStatus === "pending";
  const price = toPaise(order.totalAmount);
  const amount = price === null ? "" : currency.format(price / 100);
  const stageNames = stages[milestone] ?? stages.ORDER_PLACED;
  const localized = (lines) => stageNames.map((item, i) => lines(item, i));
  const timeline = publicHistory(order);

  if (name === "getMyDeliveryETA") {
    const state = snapshot(order);
    const eta = state.eta;
    return evidence("Delivery estimate", order, {
      estimate: eta, freshness: state.freshness, calculatedAt: eta?.calculatedAt, lastUpdated: state.receivedAt ?? lastUpdated,
    }, track, eta ? [
      `Estimated arrival for ${ordered}: ${instant(eta.earliestAt)} to ${instant(eta.latestAt)}. This is an estimate. Calculated ${instant(eta.calculatedAt)}.`,
      `${ordered} की अनुमानित डिलीवरी ${instant(eta.earliestAt)} से ${instant(eta.latestAt)} के बीच है। यह अनुमान है। गणना ${instant(eta.calculatedAt)} को हुई।`,
      `${ordered} ka estimated arrival ${instant(eta.earliestAt)} se ${instant(eta.latestAt)} hai. Yeh estimate hai. ${instant(eta.calculatedAt)} par calculate hua.`,
    ] : [
      `A current arrival estimate is unavailable for ${ordered}. Check the tracking page for the latest delivery milestone.`,
      `${ordered} के लिए अभी आगमन अनुमान उपलब्ध नहीं है। नवीनतम स्थिति ट्रैकिंग में देखें।`,
      `${ordered} ka current arrival estimate available nahi hai. Latest status tracking par dekho.`,
    ]);
  }
  if (name === "getMyDeliveryTimeline") {
    const events = timeline.events.slice(-6).map(({ type, at }) => ({ type, at }));
    return evidence("Delivery timeline", order, { events, milestone, lastUpdated: timeline.lastUpdatedAt }, track,
      localized((label, i) => [`${ordered}: ${label}.`, ...events.map(({ type, at }) => `• ${(stages[type] ?? [type, type, type])[i]}${at ? ` · ${instant(at)}` : ""}`)].join("\n")));
  }
  if (name === "getMyPaymentStatus") {
    const paid = order.paymentStatus === "paid";
    const state = paid ? "paid" : order.paymentStatus === "pending" ? "pending" : "unavailable";
    const due = !paid && order.deliveryStatus === "reached" && state === "pending";
    return evidence("Payment status", order, { status: state, amountInr: price === null ? undefined : price / 100, paidAt: paid ? order.paidAt : undefined, lastUpdated }, payment, [
      `${ordered}: ${paid ? "payment confirmed" : due ? "payment due after verified handover" : state === "pending" ? "payment has not been confirmed" : "payment status unavailable"}.${amount ? ` Order amount: ${amount}.` : ""}${paid && order.paidAt ? ` Recorded ${instant(order.paidAt)}.` : ""}`,
      `${ordered}: ${paid ? "भुगतान की पुष्टि हो चुकी है" : due ? "हैंडओवर के बाद भुगतान देय है" : "भुगतान की पुष्टि उपलब्ध नहीं है"}।${amount ? ` ऑर्डर राशि ${amount}।` : ""}`,
      `${ordered}: ${paid ? "payment confirm hai" : due ? "handover ke baad payment due hai" : "payment confirm nahi hua hai"}.${amount ? ` Order amount ${amount}.` : ""}`,
    ]);
  }
  if (name === "getMyCancellationDetails") {
    const code = order.cancellation?.reason;
    const reason = Object.hasOwn(reasons, code) ? reasons[code] : null;
    const cancelled = milestone === "CANCELLED";
    return evidence("Cancellation details", order, { canCancel, milestone, reason: reason ? code : undefined, timestamp: order.cancellation?.at, lastUpdated }, ["orders", `/users/track-order?order=${order._id}`], [
      `${ordered}: ${cancelled ? `this order was cancelled${reason ? ` (${reason[0]})` : ""}` : canCancel ? "this unpaid order is eligible for cancellation before verified handover" : "this order is no longer eligible for cancellation in the portal"}.`,
      `${ordered}: ${cancelled ? `ऑर्डर रद्द हो चुका है${reason ? ` (${reason[1]})` : ""}` : canCancel ? "हैंडओवर से पहले यह ऑर्डर रद्द किया जा सकता है" : "अब इस ऑर्डर को पोर्टल से रद्द नहीं किया जा सकता"}।`,
      `${ordered}: ${cancelled ? `order cancel ho gaya${reason ? ` (${reason[2]})` : ""}` : canCancel ? "handover verify hone se pehle order cancel kar sakte ho" : "ab portal se yeh order cancel nahi ho sakta"}.`,
    ]);
  }
  if (name === "getMyDeliveryCaptain") {
    return evidence("Captain assignment", order, { assigned: Boolean(order.captain), milestone, lastUpdated }, track, [
      `${ordered}: ${order.captain ? "a captain is assigned" : "a captain has not been assigned"}.`,
      `${ordered}: ${order.captain ? "कैप्टन नियुक्त है" : "अभी कैप्टन नियुक्त नहीं है"}।`,
      `${ordered}: ${order.captain ? "captain assign hua hai" : "abhi captain assign nahi hua"}.`,
    ]);
  }

  return evidence("Order status", order, { milestone, paymentStatus: order.paymentStatus === "paid" ? "paid" : order.paymentStatus === "pending" ? "pending" : "unavailable", canCancel, lastUpdated }, track,
    localized((label) => `${ordered}: ${label}.${amount ? ` ${amount}.` : ""}${lastUpdated ? ` ${instant(lastUpdated)}.` : ""}`));
}

async function runTool(name, args, context) {
  const invalid = validate(name, args);
  if (invalid) return { status: "rejected", code: invalid };
  try {
    if (context.signal?.aborted) return { status: "unavailable", code: "timeout" };
    if (args.orderReference && args.orderReference.toLowerCase() !== context.intent.reference?.toLowerCase()) {
      return { status: "rejected", code: "unverified_reference" };
    }
    if (name === "searchKnowledgeBase") {
      if (context.knowledgeSearch?.used) return { status: "rejected", code: "limit" };
      if (context.knowledgeSearch) context.knowledgeSearch.used = true;
      const result = await retrieve(context.redact(args.query, 240), {
        signal: context.signal, metrics: context.metrics, config: context.config,
      });
      if (context.signal?.aborted) return { status: "unavailable", code: "timeout" };
      const ids = result.results.map(context.addKnowledge).filter(Boolean);
      return { status: ids.length ? "ok" : "insufficient", evidenceIds: ids };
    }
    if (name === "getCurrentCylinderPrice") {
      const cylinder = await getCylinder().maxTimeMS(2200).lean();
      const branch = context.branch && await Branch.exists({ _id: context.branch }).maxTimeMS(2200);
      const paise = toPaise(cylinder?.price);
      if (paise === null) return { status: "unavailable", code: "price_unavailable" };
      const amount = currency.format(paise / 100);
      const row = evidence("Current cylinder price", null, { amountInr: paise / 100, bookedBranchAvailable: Boolean(branch), lastUpdated: cylinder.updatedAt },
        ["book", "/users/home"], [
          `The current published cylinder price is ${amount}.${branch ? "" : " Booking coverage for your account is unavailable."}`,
          `सिलेंडर की वर्तमान प्रकाशित कीमत ${amount} है।${branch ? "" : " आपके खाते की बुकिंग शाखा उपलब्ध नहीं है।"}`,
          `Current published cylinder price ${amount} hai.${branch ? "" : " Account ki booking coverage available nahi hai."}`,
        ]);
      return { status: "ok", evidence: row };
    }
    if (name === "listMyOrders") {
      if (context.intent.reference) {
        const { order, ambiguous } = await resolveOrder(context, {});
        return order ? { status: "ok", evidence: describeOrder("getMyOrderDetails", order) }
          : { status: ambiguous ? "clarify" : "not_found", code: "order_unavailable" };
      }
      const limit = args.limit ?? 4;
      const result = await Order.find({ user: context.owner, deliveryStatus: visible, ...(args.status ? { deliveryStatus: args.status } : {}) })
        .select("createdAt deliveryStatus deliveryStage captain")
        .sort({ createdAt: -1, _id: -1 }).skip(((args.page ?? 1) - 1) * limit).limit(limit).maxTimeMS(2200).lean();
      if (!result.length) return { status: "not_found", code: "no_matching_orders" };
      return { status: "ok", evidence: evidence("Order history", null,
        { orders: result.map((row) => ({ reference: ref(row), milestone: currentStage(row), bookedAt: row.createdAt })) },
        ["orders", "/users/orders"], [0, 1, 2].map((i) => result.map((row) =>
          `• ${ref(row)} · ${(stages[currentStage(row)] ?? stages.ORDER_PLACED)[i]}${row.createdAt ? ` · ${instant(row.createdAt)}` : ""}`).join("\n"))) };
    }

    const fallback = name === "getMyPaymentStatus" && /last|latest|पिछल|आखिरी|pichl/iu.test(context.query) ? "latest" : "active";
    const { order, ambiguous } = await resolveOrder(context, args, fallback);
    if (!order) return { status: ambiguous ? "clarify" : "not_found",
      code: context.intent.reference || args.orderReference ? "order_unavailable" : "no_matching_orders" };
    return { status: "ok", evidence: describeOrder(name, order) };
  } catch {
    return { status: "unavailable", code: "lookup_failed" };
  }
}

async function execute(name, args, context) {
  const start = performance.now();
  let timeout;
  const controller = new AbortController();
  const signal = context.signal ? AbortSignal.any([context.signal, controller.signal]) : controller.signal;
  try {
    const result = await Promise.race([
      runTool(name, args, { ...context, signal, knowledgeSearch: context.knowledgeSearch }),
      new Promise((resolve) => { timeout = setTimeout(() => { controller.abort(); resolve({ status: "unavailable", code: "timeout" }); }, name === "searchKnowledgeBase" ? 9000 : 3000); }),
    ]);
    if (context.metrics) {
      context.metrics.tools += performance.now() - start;
      context.metrics.toolNames.push(Object.hasOwn(families, name) ? name : "unknown");
    }
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { declarations, execute, validate, resolveOrder, localeIndex };
