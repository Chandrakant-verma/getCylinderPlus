const { randomUUID } = require("node:crypto");
const catalog = require("../knowledge/admin-catalog.json");
const { dayKey, shift, midnight, dayMs } = require("../services/intelligence/periods");
const knowledge = require("../services/assistant/knowledge");

const zone = "Asia/Kolkata";
const focus = { preset: "custom", from: "2026-06-12", through: "2026-06-12" };
const concept = [
  /paid order revenue|paid records|metric definitions/iu,
  /time zones?|period comparison|percentage.points/iu,
  /delivery operating|delivery lifecycle|confirmed handover/iu,
  /branch management|manage .+ branches/iu,
  /reconcil|payment failures/iu,
  /cancel\w*/iu,
  /delivery delays|investigate.+delays/iu,
  /pricing|publish cylinder|cylinder prices?/iu,
  /operational performance|sample.size limits/iu,
  /demand forecast|forecasting methodology/iu,
  /anomaly detection|median absolute deviation/iu,
  /report interpretation|evidence report/iu,
  /data coverage|unavailable measures/iu,
  /customer activity|repeat purchase/iu,
  /branch inventory|physical stock|reserved stock|inventory controls/iu,
  /stock coverage|stock gap|demand and stock/iu,
];
const titles = new Map(catalog.map(({ title }, index) => [title, index]));
function embedding(size, query, title) {
  const output = Array(size).fill(0);
  const hits = title ? [titles.get(title) ?? 30] : concept.flatMap((match, index) => match.test(query) ? [index] : []);
  for (const position of hits.length ? hits : [31]) output[position + 40] = 1;
  return output;
}

function install(axios, controls = {}) {
  const original = axios.post;
  axios.post = async (url, input, options) => {
    if (!url.startsWith("https://generativelanguage.googleapis.com/v1beta/models/")) return original(url, input, options);
    if (url.endsWith(":batchEmbedContents") && input.requests.every(({ title }) => titles.has(title))) {
      controls.embeddings = (controls.embeddings || 0) + input.requests.length;
      return { data: { embeddings: input.requests.map((item) => ({ values: embedding(item.outputDimensionality, "", item.title) })) } };
    }
    if (url.endsWith(":embedContent") && concept.some((match) => match.test(input.content.parts[0].text))) {
      const own = embedding(input.outputDimensionality, input.content.parts[0].text);
      const inherited = await original(url, input, options).catch(() => null);
      const examples = inherited?.data?.embedding?.values;
      return { data: { embedding: { values: own.map((value, index) => value + (examples?.[index] ?? 0) * 0.25) } } };
    }
    const instruction = input.systemInstruction?.parts?.[0]?.text || "";
    if (!instruction.startsWith("You are the getCylinder Intelligence")) return original(url, input, options);
    controls.requests?.push(input);
    if (controls.delay) await controls.delay(options.signal);
    if (controls.fail) throw new Error("Isolated provider timeout");
    const context = JSON.parse(input.contents[0].parts[0].text);
    let part;
    if (instruction.startsWith("You are the getCylinder Intelligence report editor")) {
      part = { text: JSON.stringify({ emphasis: "operations", observations: context.observations.slice(0, 3).map(({ id }) => id) }) };
    } else if (input.tools) {
      if (input.contents.length > 1 || !context.expectedTool) part = { text: "Evidence ready." };
      else part = { functionCall: { name: controls.toolOverride || context.expectedTool, args: controls.argsOverride ?? {} } };
    } else {
      const selected = context.evidence.filter(({ tool, id }) => tool === context.expectedTool || id.startsWith("K")).slice(0, 3);
      const evidence = selected.length ? selected : context.evidence.slice(0, 1);
      const model = { status: evidence.length ? "grounded" : "insufficient", lens: "summary",
        evidenceIds: evidence.map(({ id }) => id), claims: [], followUps: evidence.length ? ["orders"] : [] };
      const measured = evidence.find(({ metrics }) => metrics?.some(({ value }) => value != null));
      if (measured) {
        const metric = measured.metrics.find(({ value }) => value != null);
        model.claims.push({ evidenceId: measured.id, metricId: metric.id, value: metric.value });
      }
      if (controls.badPlan === "forged-number") model.claims[0].value = 9900000;
      if (controls.badPlan === "forged-citation") model.evidenceIds = ["not-collected"];
      part = { text: JSON.stringify(model) };
    }
    return { data: { candidates: [{ content: { role: "model", parts: [part] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 9 } } };
  };
  return () => { axios.post = original; };
}

async function ingest() {
  let embedded = 0;
  for (const record of catalog) {
    const row = await knowledge.saveDraft(record);
    embedded += (await knowledge.publish(row.id)).embedded;
  }
  return embedded;
}

async function seedHistory(mongoose, branches, users, now = new Date(), days = 100) {
  const Order = mongoose.model("Order");
  const today = dayKey(now, zone);
  const orders = [];
  for (let i = days; i > 0; i -= 1) {
    const date = shift(today, -i);
    const createdAt = new Date(midnight(date, zone).valueOf() + 8 * 3600000);
    const count = 3 + new Date(date).getUTCDay() % 4 + (i === 8 ? 14 : 0);
    for (let j = 0; j < count; j += 1) {
      const cancelled = j === 0 && i % 5 === 0;
      const complete = !cancelled && j !== 2;
      orders.push({
        user: users[j % users.length], branch: branches[j % branches.length], totalAmount: 800.25 + j,
        shippingAddress: "Fixture address never sent to the provider", deliveryOTP: "735195",
        createdAt, deliveredAt: complete ? new Date(createdAt.valueOf() + 4800000) : undefined,
        paidAt: complete ? new Date(createdAt.valueOf() + 4800000) : undefined,
        assignedAt: complete ? new Date(createdAt.valueOf() + 720000) : undefined,
        razorpayPaymentId: complete ? `pay_${randomUUID()}` : undefined,
        deliveryStage: cancelled ? "CANCELLED" : complete ? "DELIVERED" : "ORDER_CONFIRMED",
        deliveryStatus: cancelled ? "cancelled" : complete ? "delivered" : "pending", paymentStatus: complete ? "paid" : "pending",
        cancellation: cancelled ? { reason: "delivery_delay", at: new Date(createdAt.valueOf() + 2400000) } : undefined,
        rating: complete && j === 1 ? { score: 4 + i % 2, at: new Date(createdAt.valueOf() + 5400000) } : undefined,
      });
    }
  }
  await Order.insertMany(orders);
  return { orders: orders.length, from: shift(today, -days), through: shift(today, -1) };
}

async function seedEvaluation(mongoose, { now = new Date() } = {}) {
  const Branch = mongoose.model("Branch");
  const User = mongoose.model("User");
  const Admin = mongoose.model("Admin");
  const Order = mongoose.model("Order");
  const branches = await Branch.create(["Raipur Main Branch", "Bhilai Operations Branch", "=SUM(1+1)", "Quiet Branch"].map((branchName) => ({
    branchName, branchAddress: "Fixtures only", contactNumber: "9999999990", createdAt: new Date("2026-01-01"),
  })));
  const branch = branches[0]._id;
  const hash = await User.hashPassword("Isolated business evaluation password");
  const account = (name, overrides) => ({
    branch, name: { firstName: name, lastName: "Eval" }, email: `${name.toLowerCase()}@example.test`, password: hash,
    address: "Private fixture address", contactNumber: "9999999999", createdAt: new Date("2026-01-01"), ...overrides,
  });
  const start = new Date("2026-06-11T18:31:00Z");
  const earlier = new Date(start - dayMs);
  const done = new Date(start.valueOf() + 100 * 60000);
  const [alice, bob, carol] = await User.create([account("Alice"), account("Bob"), account("Carol", { createdAt: start })]);
  const [admin, restricted, otherAdmin] = await Admin.create([account("Admin"), account("Restricted", { intelligenceBranches: [branch] }), account("Reviewer")]);
  const order = { user: alice._id, branch, shippingAddress: "Private fixture order address", deliveryOTP: "735195", createdAt: start };
  await Order.create([
    { ...order, totalAmount: 0.1, deliveryStatus: "delivered", deliveryStage: "DELIVERED", paymentStatus: "paid", paidAt: done, deliveredAt: done,
      assignedAt: new Date(start.valueOf() + 30 * 60000), razorpayPaymentId: "pay_privateFixture", rating: { score: 5, at: done },
      events: [{ _id: "fixture-failure", actorRole: "payment", type: "PAYMENT_FAILED", at: new Date(start.valueOf() + 45 * 60000) }] },
    { ...order, totalAmount: 0.2, deliveryStatus: "delivered", deliveryStage: "DELIVERED", paymentStatus: "paid", deliveredAt: done },
    { ...order, user: bob._id, totalAmount: 9999, deliveryStatus: "reached" },
    { ...order, user: carol._id, totalAmount: 777, deliveryStatus: "cancelled", cancellation: { reason: "delivery_delay", at: done } },
    { ...order, branch: branches[1]._id, totalAmount: 129, deliveryStatus: "delivered", paymentStatus: "paid", paidAt: done, deliveredAt: done, razorpayPaymentId: "pay_privateBranch" },
    { ...order, branch: branches[2]._id, totalAmount: 250 },
    { ...order, branch: branches[3]._id, totalAmount: 850 },
    { ...order, createdAt: earlier, totalAmount: 0.05, deliveryStatus: "delivered", paymentStatus: "paid", deliveredAt: earlier },
    { ...order, createdAt: new Date("2026-06-11T18:29:59Z"), totalAmount: 990 },
  ]);
  const history = await seedHistory(mongoose, branches.slice(0, 2).map(({ _id }) => _id), [alice._id, bob._id, carol._id], now);
  return { admin, restricted, otherAdmin, alice, branches, history, focus,
    selections: { focus: { ...focus, branch: String(branch) },
      history: { preset: "last30" }, empty: { preset: "custom", from: "2026-02-01", through: "2026-02-01", branch: String(branch) },
      sparse: { ...focus, branch: String(branches[3]._id) } },
  };
}

module.exports = { install, ingest, seedHistory, seedEvaluation };
