const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { createServer } = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const axios = require("axios");
const { io: connectSocket } = require("socket.io-client");

Object.assign(process.env, {
  JWT_SECRET: randomUUID(),
  CLIENT_URL: "http://localhost:5173",
  RAZORPAY_KEY_ID: "rzp_test_logistics",
  RAZORPAY_KEY_SECRET: randomUUID(),
  RAZORPAY_WEBHOOK_SECRET: randomUUID(),
  GOOGLE_MAPS_API: "maps-fixture",
});
const app = require("../app");
const { initializeSocket } = require("../socket");
const { issueToken } = require("../middlewares/auth.middleware");
const { drainNotifications } = require("../services/notifications.service");
const Admin = require("../models/admin.model");
const User = require("../models/user.model");
const Captain = require("../models/captain.model");
const Branch = require("../models/branch.model");
const Order = require("../models/order.model");
const Notification = require("../models/notification.model");

const uri = process.env.TEST_MONGO_URI ?? "mongodb://127.0.0.1:27017";
const database = `getcylinder_logistics_${randomUUID().replaceAll("-", "")}`;
const password = "Isolated test account only 51";
let io;
let base;
let branch;
let admin;
let buyer;
let stranger;
let captains;
const openClients = new Set();

async function start() {
  const server = createServer(app);
  io = initializeSocket(server);
  app.set("io", io);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
}

async function connectDb() {
  await mongoose.connect(uri, { dbName: database, serverSelectionTimeoutMS: 5000 });
}

async function stop() {
  for (const socket of openClients) socket.disconnect();
  openClients.clear();
  await io?.close();
  io = null;
}

function token({ document, role }) {
  return issueToken(document, role);
}

async function request(path, { actor, method = "GET", body, headers = {}, expected = 200 } = {}) {
  const options = { ...headers };
  if (actor) options.Authorization = `Bearer ${typeof actor === "string" ? actor : token(actor)}`;
  if (body !== undefined) options["Content-Type"] = "application/json";
  const response = await fetch(base + path, { method, headers: options, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const result = response.headers.get("content-type")?.includes("json") ? await response.json() : null;
  if (expected !== null) assert.equal(response.status, expected, `${method} ${path} ${JSON.stringify(result)}`);
  return { status: response.status, ...result };
}

function post(path, actor, body, expected = 200) {
  return request(path, { actor, method: "POST", body, expected });
}

async function webhook(event, payment) {
  const body = JSON.stringify({ event, payload: { payment: { entity: payment } } });
  const signature = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex");
  return request("/payments/webhook", { method: "POST", expected: 204, body, headers: { "X-Razorpay-Signature": signature } });
}

async function socketFor(actor) {
  const socket = connectSocket(base, { transports: ["websocket"], auth: { token: token(actor) }, reconnection: false });
  openClients.add(socket);
  await once(socket, "connect", { signal: AbortSignal.timeout(3000) });
  return socket;
}

function next(socket, event, predicate) {
  return new Promise((resolve, reject) => {
    const received = (value) => {
      if (!predicate(value)) return;
      clearTimeout(timeout);
      socket.off(event, received);
      resolve(value);
    };
    const timeout = setTimeout(() => {
      socket.off(event, received);
      reject(new Error(`Expected ${event}`));
    }, 5000);
    timeout.unref();
    socket.on(event, received);
  });
}

before(async () => {
  await connectDb();
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  branch = await Branch.create({ branchName: "Central branch", branchAddress: "Central depot", contactNumber: "9999999991" });
  const other = await Branch.create({ branchName: "Other branch", branchAddress: "Other depot", contactNumber: "9999999992" });
  const hash = await User.hashPassword(password);
  const create = async (Model, role, name, location = branch) => ({
    role, document: await Model.create({
      branch: location._id, name: { firstName: name, lastName: "Logistics" },
      email: `${name.toLowerCase()}@example.test`, password: hash, address: "Experiment delivery address", contactNumber: "9999999999",
    }),
  });
  admin = await create(Admin, "admin", "Admin");
  buyer = await create(User, "user", "Customer");
  stranger = await create(User, "user", "Stranger");
  captains = await Promise.all([create(Captain, "captain", "First"), create(Captain, "captain", "Second"), create(Captain, "captain", "Different", other)]);
  await start();
  await post("/admins/setPrice", admin, { price: "899.25" });
});

after(async () => {
  await stop();
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("Phase 3 logistics and durable notifications", { timeout: 55000 }, async (suite) => {
  let order;
  let driver;
  let userSocket;
  let driverSocket;
  let etaCalls = 0;
  let routeAvailable = false;
  let replacement;

  suite.mock.method(axios, "get", async (url, config) => {
    assert.match(url, /distancematrix\/json$/);
    assert.equal(config.params.departure_time, "now");
    etaCalls += 1;
    if (!routeAvailable) throw new Error("Routing unavailable in fixture");
    return { data: { status: "OK", rows: [{ elements: [{
      status: "OK", duration: { value: 210 }, duration_in_traffic: { value: 240 }, distance: { value: 1500 },
    }] }] } };
  });

  suite.mock.method(axios, "request", async ({ data }) => ({
    data: { id: "order_logistics1", amount: data.amount, currency: data.currency },
  }));

  await suite.test("server-confirmed booking and concurrent captain assignment", async () => {
    const key = randomUUID();
    const opts = { actor: buyer, method: "POST", body: {}, headers: { "Idempotency-Key": key }, expected: null };
    const results = await Promise.all([request("/users/orders", opts), request("/users/orders", opts)]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201]);
    order = results[0].order;
    assert.equal(order._id, results[1].order._id);
    assert.equal(order.deliveryStage, "ORDER_CONFIRMED");
    assert.equal(order.events, undefined);
    const queue = await request("/captains/assigned-orders/page?pageSize=1", { actor: captains[0] });
    assert.equal(queue.available.records[0]._id, order._id);
    assert.equal(queue.assigned.pagination.total, 0);
    const history = await request(`/users/orders/${order._id}/history`, { actor: buyer });
    assert.deepEqual(history.events.map(({ type }) => type), ["ORDER_PLACED", "ORDER_CONFIRMED"]);
    assert.ok(history.events.every(({ at, orderId }) => at && orderId === order._id));
    assert.equal(history.order.deliveryOTP, undefined);
    await request(`/users/orders/${order._id}/history`, { actor: stranger, expected: 404 });
    await post(`/captains/orders/${order._id}/claim`, captains[2], { deferStart: true }, 409);

    const claims = await Promise.all(captains.slice(0, 2).map((actor) =>
      request(`/captains/orders/${order._id}/claim`, { actor, method: "POST", body: { deferStart: true }, expected: null })));
    assert.deepEqual(claims.map(({ status }) => status).sort(), [200, 409]);
    driver = captains[claims.findIndex(({ status }) => status === 200)];
    const loser = captains.find((actor) => actor !== driver);
    assert.equal((await post(`/captains/orders/${order._id}/claim`, driver, { deferStart: true })).order.deliveryStage, "CAPTAIN_ASSIGNED");
    await post(`/captains/orders/${order._id}/start`, loser, {}, 404);
    await post(`/captains/orders/${order._id}/arriving`, driver, {}, 409);
    await post("/captains/verifyOtp", driver, { orderId: order._id, otp: order.deliveryOTP }, 409);
    await request(`/captains/orders/${order._id}/history`, { actor: loser, expected: 404 });
    assert.equal((await request(`/admins/orders/${order._id}/history`, { actor: admin })).events.filter(({ type }) => type === "CAPTAIN_ASSIGNED").length, 1);
  });

  await suite.test("authorized start, stale location, ETA failure, and recovery after disconnect", async () => {
    userSocket = await socketFor(buyer);
    driverSocket = await socketFor(driver);
    const point = { orderId: order._id, locationData: { lat: 21.251, lng: 81.626 } };
    const publish = (socket, updates = point) => socket.timeout(3000).emitWithAck("location_update_from_captain_for_server", updates);
    assert.equal((await publish(driverSocket)).accepted, false);
    assert.equal((await publish(userSocket)).accepted, false);
    await request(`/users/orders/${order._id}/tracking`, { actor: stranger, expected: 404 });
    await Promise.all([1, 2].map(() => post(`/captains/orders/${order._id}/start`, driver, {})));
    await delay(1050);
    const signal = next(userSocket, "tracking:updated", ({ location }) => Boolean(location));
    assert.equal((await publish(driverSocket)).accepted, true);
    assert.deepEqual((await signal).location, point.locationData);
    for (let tries = 0; etaCalls === 0 && tries < 20; tries += 1) await delay(30);
    assert.equal(etaCalls, 1);
    assert.equal((await request(`/users/orders/${order._id}/tracking`, { actor: buyer })).eta, null);

    await Order.updateOne({ _id: order._id }, { $set: { "tracking.receivedAt": new Date(Date.now() - 75000) } }, { timestamps: false });
    const stale = await request(`/users/orders/${order._id}/tracking`, { actor: buyer });
    assert.equal(stale.freshness, "stale");
    assert.equal(stale.eta, null);
    userSocket.disconnect();

    routeAvailable = true;
    await Order.updateOne({ _id: order._id }, { $set: { "tracking.etaAttemptedAt": new Date(Date.now() - 180000) } }, { timestamps: false });
    await delay(1050);
    const etaEvent = next(driverSocket, "tracking:updated", ({ eta }) => Boolean(eta));
    const autoArrival = next(driverSocket, "delivery:updated", ({ milestone }) => milestone === "ARRIVING_SOON");
    assert.equal((await publish(driverSocket, { ...point, locationData: { lat: 21.26, lng: 81.63 } })).accepted, true);
    const { eta } = await etaEvent;
    await autoArrival;
    assert.ok(eta.earliestAt < eta.latestAt);
    assert.deepEqual((await request(`/users/orders/${order._id}/tracking`, { actor: buyer })).eta, eta);
    userSocket = await socketFor(buyer);
    assert.equal((await publish(driverSocket)).accepted, false);
    assert.equal(etaCalls, 2);

    await post(`/captains/orders/${order._id}/arriving`, driver);
    await post(`/captains/orders/${order._id}/arriving`, driver);
    await post(`/captains/orders/${order._id}/start`, driver, {}, 409);
    const data = await request(`/users/orders/${order._id}/history`, { actor: buyer });
    for (const type of ["OUT_FOR_DELIVERY", "ARRIVING_SOON"]) assert.equal(data.events.filter((event) => event.type === type).length, 1);
  });

  await suite.test("OTP, captured webhook recovery, and one owner rating", async () => {
    const delivery = await post("/captains/verifyOtp", driver, { orderId: order._id, otp: order.deliveryOTP });
    assert.equal(delivery.paymentRequired, true);
    await post("/captains/verifyOtp", driver, { orderId: order._id, otp: order.deliveryOTP }, 409);
    await post(`/users/orders/${order._id}/cancel`, buyer, { reason: "other" }, 409);
    const tracking = await request(`/users/orders/${order._id}/tracking`, { actor: buyer });
    assert.equal(tracking.location, null);
    assert.equal(tracking.eta, null);
    const checkout = await post("/users/create-order", buyer, { orderId: order._id });
    const payment = { id: "pay_logistics1", order_id: checkout.orderId, currency: "INR", amount: checkout.amount, amount_refunded: 0 };
    await webhook("payment.failed", { ...payment, status: "failed" });
    await webhook("payment.failed", { ...payment, status: "failed" });
    await webhook("payment.captured", { ...payment, status: "captured" });
    await webhook("payment.captured", { ...payment, status: "captured" });
    const { order: done, events } = await request(`/users/orders/${order._id}/history`, { actor: buyer });
    assert.equal(done.paymentStatus, "paid");
    assert.equal(done.deliveryStage, "DELIVERED");
    assert.ok(done.deliveredAt);
    assert.equal(events.filter(({ type }) => type === "DELIVERED").length, 1);
    await post(`/users/orders/${order._id}/rating`, stranger, { score: 4 }, 404);
    await post(`/users/orders/${order._id}/rating`, buyer, { score: 6 }, 400);
    await post(`/users/orders/${order._id}/rating`, buyer, { score: 4, feedback: "The delivery was completed." }, 201);
    await post(`/users/orders/${order._id}/rating`, buyer, { score: 5 }, 409);
    assert.equal((await request(`/users/orders/${order._id}/history`, { actor: buyer })).order.rating.score, 4);
    assert.equal((await request(`/captains/orders/${order._id}/history`, { actor: driver })).order.rating, undefined);
    const delivered = await request("/captains/history/page?pageSize=1", { actor: driver });
    assert.equal(delivered.records[0]._id, order._id);
    assert.equal(delivered.pagination.total, 1);
    await post(`/captains/orders/${order._id}/start`, driver, {}, 409);
  });

  await suite.test("reorder at current price, structured cancellation, and historical evidence", async () => {
    await post("/admins/setPrice", admin, { price: "950" });
    const result = await post(`/users/orders/${order._id}/reorder`, buyer, {}, 201);
    replacement = result.order;
    assert.notEqual(replacement._id, order._id);
    assert.equal(replacement.totalAmount, 950);
    await post(`/users/orders/${order._id}/reorder`, buyer, {}, 409);
    await post(`/users/orders/${replacement._id}/rating`, buyer, { score: 4 }, 409);
    await post(`/users/orders/${replacement._id}/cancel`, buyer, { reason: "customer_unavailable" }, 400);
    await post(`/users/orders/${replacement._id}/cancel`, buyer, { reason: "changed_mind" });
    await post(`/users/orders/${replacement._id}/cancel`, buyer, { reason: "other" });
    const history = await request(`/users/orders/${replacement._id}/history`, { actor: buyer });
    assert.equal(history.events.filter(({ type }) => type === "CANCELLED").length, 1);
    assert.equal(history.events.at(-1).reason, "changed_mind");

    const legacy = await Order.create({
      deliveryStatus: "cancelled", branch: branch._id, user: buyer.document._id,
      shippingAddress: "Historical booking address", totalAmount: 99, deliveryOTP: "100001",
    });
    const prior = await request(`/users/orders/${legacy.id}/history`, { actor: buyer });
    assert.equal(prior.milestone, "CANCELLED");
    assert.deepEqual(prior.events.map(({ type }) => type), ["ORDER_PLACED"]);
    assert.equal(prior.lastUpdatedAt, legacy.createdAt.toISOString());
  });

  await suite.test("outbox interruption, service restart, authenticated inbox and read state", async (check) => {
    const actual = Order.updateOne;
    const interrupted = check.mock.method(Order, "updateOne", function (filter, patch, options) {
      if (patch.$set?.["events.$[processed].pending"] === false) throw new Error("Interrupted after delivery to inbox");
      return actual.call(this, filter, patch, options);
    });
    await assert.rejects(drainNotifications(io), /Interrupted/);
    const before = (await request("/notifications?limit=30", { actor: buyer })).notifications;
    assert.equal(before.length, 1);
    interrupted.mock.restore();

    await stop();
    await mongoose.disconnect();
    await connectDb();
    await start();
    const loggedIn = await post("/users/login", null, { email: buyer.document.email, password });
    await drainNotifications(io);
    await drainNotifications(io);
    const { notifications } = await request("/notifications?limit=30", { actor: loggedIn.token });
    assert.ok(notifications.some(({ id }) => id === before[0].id));
    assert.equal(new Set(notifications.map(({ id }) => id)).size, notifications.length);
    assert.equal(notifications.filter(({ type }) => type === "PAYMENT_FAILED").length, 1);
    assert.equal(notifications.filter(({ type }) => type === "PAYMENT_SUCCESS").length, 1);
    const page = await request("/notifications?limit=2", { actor: buyer });
    const nextPage = await request(`/notifications?limit=2&before=${page.nextCursor}`, { actor: buyer });
    assert.notEqual(page.notifications[1].id, nextPage.notifications[0].id);
    const item = notifications[0];
    assert.equal((await request("/notifications/unread-count", { actor: buyer })).count, notifications.length);
    await request(`/notifications/${item.id}/read`, { actor: stranger, method: "PATCH", expected: 404 });
    await request(`/notifications/${item.id}/read`, { actor: buyer, method: "PATCH" });
    await request(`/notifications/${item.id}/read`, { actor: buyer, method: "PATCH" });
    assert.equal((await request("/notifications/unread-count", { actor: buyer })).count, notifications.length - 1);
    await request("/notifications/read-all", { actor: buyer, method: "PATCH" });
    assert.equal((await request("/notifications/unread-count", { actor: buyer })).count, 0);
    await post("/users/logout", loggedIn.token);
    const again = await post("/users/login", null, { email: buyer.document.email, password });
    assert.equal((await request("/notifications?limit=30", { actor: again.token })).notifications.length, notifications.length);
    assert.equal(await Notification.countDocuments({ recipientId: stranger.document._id }), 0);
  });

  await suite.test("paginated admin records, independent aggregates, and sanitized audit", async () => {
    const first = await request("/admins/orders/page?pageSize=1", { actor: admin });
    const second = await request("/admins/orders/page?pageSize=1&page=2", { actor: admin });
    assert.equal(first.pagination.total, 3);
    assert.notEqual(first.records[0]._id, second.records[0]._id);
    const paid = await request(`/admins/orders/page?payment=paid&search=${order._id.slice(-7)}`, { actor: admin });
    assert.equal(paid.records[0]._id, order._id);
    assert.equal((await request("/admins/orders/page?search=Customer", { actor: admin })).pagination.total, 3);
    assert.equal((await request("/admins/orders/page?status=cancelled", { actor: admin })).pagination.total, 2);
    await request("/admins/orders/page?pageSize=51", { actor: admin, expected: 400 });
    await request("/admins/orders/page?branch%5B%24ne%5D=anything&branch=bad", { actor: admin, expected: 400 });
    await request("/admins/orders/page?from=2026-02-31", { actor: admin, expected: 400 });
    await request("/admins/users/page?sort=name&search=Customer%20Logistics", { actor: admin });
    await request("/admins/captains/page?search=Logistics&sort=name", { actor: admin });
    assert.equal((await request("/admins/branches/page?search=Central", { actor: admin })).pagination.total, 1);
    const metrics = await request("/admins/dashboard", { actor: admin });
    assert.equal(metrics.total, 3);
    assert.equal(metrics.paid, 899.25);
    assert.equal(metrics.durations.ratingAverage, 4);
    assert.equal(metrics.durations.fulfillmentSamples, 1);
    assert.equal(metrics.cancellationRate, 2 / 3);
    assert.equal(metrics.captains[0].completionRate, 1);
    const audit = await request("/admins/audit?pageSize=50", { actor: admin });
    assert.ok(audit.records.some(({ type }) => type === "PRICE_UPDATED"));
    assert.ok(audit.records.some(({ type }) => type === "PAYMENT_VERIFIED"));
    assert.doesNotMatch(JSON.stringify(audit), /deliveryOTP|razorpayPaymentId|Experiment delivery address/);
    await request("/admins/audit", { actor: buyer, expected: 401 });
  });
});
