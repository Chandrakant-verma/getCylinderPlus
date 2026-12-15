const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { createHmac, randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const axios = require("axios");

Object.assign(process.env, { JWT_SECRET: randomUUID(), GEMINI_API_KEY: "fixture", RAZORPAY_WEBHOOK_SECRET: randomUUID() });
const app = require("../app");
const { issueToken } = require("../middlewares/auth.middleware");
const Order = require("../models/order.model");
const Notification = require("../models/notification.model");
const { Inventory, InventoryMovement } = require("../models/inventory.models");
const { publishSupport } = require("../services/support");
const { recoverInventory } = require("../services/booking-recovery");
const inventory = require("../services/inventory");
const { scope } = require("../services/intelligence/access");
const tools = require("../services/intelligence/tools");
const { call } = require("../services/assistant/gemini");
const { plain } = require("../services/assistant/grounding");

const dbName = `getcylinder_product_${randomUUID().replaceAll("-", "")}`;
const base = "/admins/inventory";
const uri = process.env.TEST_MONGO_URI ?? "mongodb://127.0.0.1:27017";
const uid = () => randomUUID();
let server, west, east, admin, limited, captain, buyer, buyer2, buyer3, old, cancelled, continued, paidOrder;
const actors = [];

before(async () => {
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000 });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  [west, east] = await mongoose.model("Branch").create(["West warehouse", "East warehouse"].map((branchName) => ({
    branchName, branchAddress: "Isolated address", contactNumber: "9999999990",
  })));
  await mongoose.model("Cylinder").create({ price: "845.25" });
  const password = await mongoose.model("User").hashPassword("Isolated Phase 6 account");
  async function person(role, name, branch, extra) {
    const model = mongoose.model({ admin: "Admin", user: "User", captain: "Captain" }[role]);
    const record = await model.create({ name: { firstName: name, lastName: "Fixture" }, email: `${name.toLowerCase()}@example.test`,
      password, contactNumber: "9999999999", address: "Private fixture address", branch: branch._id, ...extra });
    const actor = { record, role, token: issueToken(record, role) };
    actors.push(actor);
    return actor;
  }
  [admin, limited, captain, buyer, buyer2, buyer3, old] = await Promise.all([
    person("admin", "Admin", west), person("admin", "Limited", east, { intelligenceBranches: [east._id] }),
    person("captain", "Captain", west), person("user", "Anaya", west), person("user", "Riya", west),
    person("user", "Tejal", west), person("user", "Legacy", east),
  ]);
  server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

async function api(path, { actor = admin, method = "GET", body, headers = {}, expected = 200 } = {}) {
  const opts = { ...headers };
  if (actor) opts.Authorization = `Bearer ${actor.token}`;
  if (body !== undefined) opts["Content-Type"] = "application/json";
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: opts, body: typeof body === "string" ? body : body === undefined ? undefined : JSON.stringify(body) });
  const data = response.headers.get("content-type")?.includes("json") ? await response.json() : null;
  if (expected !== null) assert.equal(response.status, expected, `${method} ${path} ${JSON.stringify(data)}`);
  return { status: response.status, data, response };
}

function post(path, actor, body, expected = 200, headers) {
  return api(path, { actor, method: "POST", body, expected, headers });
}

function action(branch, type, fields, expected = 201, actor = admin) {
  return post(`${base}/${branch.id}/movements`, actor, { requestKey: uid(), type, reason: "Fixture reconciliation", ...fields }, expected);
}

function book(actor, key, expected = 201) {
  return post("/users/orders", actor, {}, expected, { "Idempotency-Key": key ?? uid() });
}

test("reconciled initialization and branch scopes preserve unmanaged bookings", async () => {
  const before = (await api(base)).data.branches;
  assert.ok(before.every(({ initialized, balance }) => !initialized && balance === null));
  await action(west, "enable", {}, 409);
  await action(west, "opening", { quantity: 2, threshold: 1, capacity: 4 }, 404, limited);
  await action(west, "opening", { quantity: 2, threshold: 1, capacity: 4 }, 401, buyer);
  const opening = await action(west, "opening", { quantity: 2, threshold: 1, capacity: 4 });
  assert.deepEqual(opening.data.stock.balance, { physical: 2, reserved: 0, available: 2 });
  await action(west, "enable", {});
  const managed = await Inventory.findById(west.id).lean();
  assert.equal(managed.enabled, true);
  const legacy = await book(old);
  assert.equal(legacy.data.order.inventoryManaged, false);
  assert.equal(await InventoryMovement.countDocuments({ branch: east.id }), 0);
  assert.deepEqual((await api(base, { actor: limited })).data.branches.map(({ id }) => id), [east.id]);
  assert.equal((await api(`${base}?search=west`)).data.branches[0].id, west.id);
  assert.equal((await api(`${base}/${west.id}`)).data.balance.available, 2);
  await api(`${base}/${west.id}`, { actor: limited, expected: 404 });
});

test("concurrent reservations avoid overselling, replay a UUID and reconcile cancellations by dispatch state", async () => {
  const key = uid();
  const results = await Promise.all([book(buyer, key, null), book(buyer, key, null), book(buyer2, uid(), null), book(buyer3, uid(), null)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201, 201, 409]);
  const orders = [...new Map(results.filter(({ data }) => data?.order).map(({ data }) => [data.order._id, data.order])).values()];
  assert.equal(orders.length, 2);
  assert.deepEqual(inventory.serialize(await Inventory.findById(west.id)).balance, { physical: 2, reserved: 2, available: 0 });
  const owner = (order) => actors.find(({ record }) => record.id === order.user);
  await post(`/users/orders/${orders[0]._id}/cancel`, owner(orders[0]), { reason: "changed_mind" });
  await post(`/users/orders/${orders[0]._id}/cancel`, owner(orders[0]), { reason: "changed_mind" });
  await post(`/captains/orders/${orders[1]._id}/claim`, captain, {});
  await post(`/captains/orders/${orders[1]._id}/claim`, captain, {});
  await post(`/users/orders/${orders[1]._id}/cancel`, owner(orders[1]), { reason: "delivery_delay" });
  cancelled = orders[1]._id;
  assert.deepEqual(inventory.serialize(await Inventory.findById(west.id)).balance, { physical: 1, reserved: 0, available: 1 });
  await inventory.publish();
  assert.equal(await Notification.countDocuments({ type: "INVENTORY_LOW", recipientId: admin.record._id }), 1);
  assert.equal(await Notification.countDocuments({ type: "INVENTORY_LOW", recipientId: limited.record._id }), 0);
  const fields = { order: cancelled, quantity: 1 };
  await action(west, "return", fields);
  await action(west, "return", fields, 200);
  await inventory.publish();
  assert.equal(await InventoryMovement.countDocuments({ type: "return", order: cancelled }), 1);
  assert.equal(await InventoryMovement.countDocuments({ type: "dispatch", branch: west.id }), 1);
  assert.equal(await InventoryMovement.countDocuments({ type: "release", branch: west.id }), 1);
  assert.deepEqual(inventory.serialize(await Inventory.findById(west.id)).balance, { physical: 2, reserved: 0, available: 2 });
  await action(west, "correction", { quantity: -3 }, 409);
});

test("recover a reservation and physical dispatch between standalone writes", async () => {
  const draft = await Order.create({ user: buyer3.record._id, branch: west._id, deliveryOTP: "654321", totalAmount: 845.25,
    paymentStatus: "pending", deliveryStatus: "preparing", shippingAddress: buyer3.record.address, activeBooking: buyer3.record._id });
  assert.equal(await inventory.decideBooking(draft), "reserved");
  await api(`/users/orders/${draft.id}/history`, { actor: buyer3, expected: 404 });
  assert.ok(!(await api("/users/orders", { actor: buyer3 })).data.orders.some(({ _id }) => _id === draft.id));
  assert.equal((await Order.findById(draft.id)).deliveryStatus, "preparing");
  await mongoose.disconnect();
  assert.equal((await api("/ready", { actor: null, expected: 503 })).data.status, "unavailable");
  assert.equal((await api("/live", { actor: null })).data.status, "alive");
  await new Promise((resolve) => server.close(resolve));
  await mongoose.connect(uri, { dbName });
  server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const ready = await api("/ready", { actor: null });
  assert.equal(ready.data.status, "ready");
  assert.match(ready.response.headers.get("X-Request-ID"), /^[0-9a-f-]{36}$/u);
  await api("/admins/operations/metrics", { actor: buyer, expected: 401 });
  await recoverInventory();
  await recoverInventory();
  continued = await Order.findById(draft.id);
  assert.equal(continued.deliveryStage, "ORDER_CONFIRMED");
  assert.equal(continued.inventoryState, "reserved");
  await post(`/captains/orders/${continued.id}/claim`, captain, { deferStart: true });
  await Order.updateOne({ _id: continued._id }, { $set: { startedAt: new Date(), deliveryStage: "OUT_FOR_DELIVERY", inventoryPending: true } });
  await recoverInventory();
  await recoverInventory();
  const state = inventory.serialize(await Inventory.findById(west.id)).balance;
  assert.deepEqual(state, { physical: 1, reserved: 0, available: 1 });
  assert.equal((await Order.findById(continued.id)).inventoryState, "dispatched");
  await api(`${base}/${west.id}/movements`, { actor: limited, expected: 404 });
  const facts = await tools.execute("getBranchInventory", {}, { role: "admin", access: scope(admin.record),
    selection: { branch: west.id }, now: new Date() });
  assert.equal(facts.metrics.find(({ id }) => id === "stockAvailable").value, 1);
  await assert.rejects(() => tools.execute("getBranchInventory", {}, { role: "admin", access: scope(limited.record),
    selection: { branch: west.id }, now: new Date() }), { status: 404 });
});

test("verified receipt uses capture-time amount and has role and ownership checks", async () => {
  await post("/captains/verifyOtp", captain, { orderId: continued.id, otp: "654321" });
  const gatewayOrder = "order_ReceiptFixture";
  await Order.updateOne({ _id: continued._id }, { $set: { razorpayOrderId: gatewayOrder } });
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_ReceiptFixture",
    order_id: gatewayOrder, status: "captured", amount_refunded: 0, amount: 84525, currency: "INR", method: "upi" } } } });
  const signature = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex");
  await post("/payments/webhook", null, body, 204, { "X-Razorpay-Signature": signature });
  await post("/payments/webhook", null, body, 204, { "X-Razorpay-Signature": signature });
  paidOrder = continued.id;
  await mongoose.model("Cylinder").updateOne({}, { $set: { price: "999" } });
  const path = `/users/orders/${paidOrder}/receipt`;
  const details = (await api(`${path}/details`, { actor: buyer3 })).data;
  assert.equal(details.amountPaise, 84525);
  assert.equal(details.method, "UPI");
  assert.doesNotMatch(JSON.stringify(details), /pay_ReceiptFixture|Private fixture address|654321/);
  const pdf = (await api(path, { actor: buyer3 })).response;
  assert.match(Buffer.from(await pdf.arrayBuffer()).subarray(0, 10).toString(), /^%PDF-/u);
  assert.equal(pdf.headers.get("Cache-Control"), "private, no-store");
  await api(path, { actor: buyer, expected: 404 });
  await api(`/admins/orders/${paidOrder}/receipt`, { actor: limited, expected: 404 });
  await api(`/admins/orders/${paidOrder}/receipt`);
  await api(`/users/orders/${cancelled}/receipt`, { actor: buyer3, expected: 404 });
  assert.equal((await Inventory.findById(west.id)).physical, 1);
  await Order.updateOne({ _id: paidOrder }, { $unset: { paymentReceipt: 1 } });
  const legacy = (await api(`${path}/details`, { actor: buyer3 })).data;
  assert.equal(legacy.amountPaise, 84525);
  assert.equal(legacy.reference, details.reference);
  await Order.updateOne({ _id: paidOrder }, { $pull: { events: { type: "PAYMENT_VERIFIED" } } });
  await api(path, { actor: buyer3, expected: 404 });
});

test("support requests, scoped access, durable notifications, editable handoff and bounded retries", async () => {
  const content = { category: "payment", subject: "Help with receipt", description: "Please check whether my payment receipt is ready.", orderId: paidOrder, requestId: uid() };
  const created = (await post("/users/support", buyer3, content, 201)).data;
  assert.equal((await post("/users/support", buyer3, content, 200)).data.id, created.id);
  await post("/users/support", buyer, { ...content, requestId: uid() }, 404);
  await api(`/users/support/${created.id}`, { actor: buyer2, expected: 404 });
  await api(`/admins/support/${created.id}`, { actor: limited, expected: 404 });
  const reply = { requestId: uid(), message: "Your verified receipt is now available.", status: "resolved", priority: "high" };
  assert.equal((await post(`/admins/support/${created.id}/replies`, admin, reply)).data.status, "resolved");
  assert.equal((await post(`/admins/support/${created.id}/replies`, admin, reply)).data.entries.length, 1);
  await publishSupport();
  await publishSupport();
  assert.equal(await Notification.countDocuments({ ticketId: created.id, recipientId: buyer3.record._id }), 1);
  assert.equal(await Notification.countDocuments({ ticketId: created.id, recipientId: admin.record._id }), 1);
  assert.equal(await Notification.countDocuments({ ticketId: created.id, recipientId: limited.record._id }), 0);
  assert.equal(plain("unavailable", "en").actions[0].href, "/users/support?create=1");
});

test("stock ledger cursor remains consistent while pending movements are published", async () => {
  for (let i = 0; i < 22; i += 1) await action(west, "settings", { threshold: 1 });
  const path = `${base}/${west.id}/movements`;
  const first = (await api(path)).data;
  assert.equal(first.movements.length, 20);
  assert.ok(first.next);
  await inventory.publish();
  const second = (await api(`${path}?before=${first.next}`)).data;
  const ids = [...first.movements, ...second.movements].map(({ _id }) => _id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(second.next, null);
  assert.equal(ids.length, await InventoryMovement.countDocuments({ branch: west.id }));
});

test("Gemini retries transient service responses once and honors cancellation", async (t) => {
  let tries = 0;
  t.mock.method(axios, "post", async () => {
    tries += 1;
    if (tries === 1) throw Object.assign(new Error("fixture"), { response: { status: 503 } });
    return { data: { ok: true } };
  });
  assert.deepEqual(await call("gemini-3.5-flash-lite", "generateContent", {}, undefined, 2500), { ok: true });
  assert.equal(tries, 2);
  t.mock.restoreAll();
  let rejects = 0;
  t.mock.method(axios, "post", async () => {
    rejects += 1;
    throw Object.assign(new Error("fixture"), { response: { status: 401 } });
  });
  await assert.rejects(() => call("gemini-3.5-flash-lite", "generateContent", {}, undefined, 2500), { status: 502 });
  assert.equal(rejects, 1);
  await assert.rejects(() => call("gemini-3.5-flash-lite", "generateContent", {}, AbortSignal.abort(), 2500));
  assert.equal(rejects, 1);
});
