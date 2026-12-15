const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { createHmac, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { resolve } = require("node:path");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const axios = require("axios");
const { io: connectSocket } = require("socket.io-client");

process.env.JWT_SECRET = randomUUID();
process.env.RAZORPAY_KEY_ID = "rzp_test_integration";
process.env.RAZORPAY_KEY_SECRET = randomUUID();
process.env.RAZORPAY_WEBHOOK_SECRET = randomUUID();
process.env.GOOGLE_MAPS_API = "maps-integration-test";
process.env.CLIENT_URL = "http://localhost:5173";
process.env.CAPTAIN_SIGNUP_CODE = "integration-only";

const app = require("../app");
const { initializeSocket } = require("../socket");
const Admin = require("../models/admin.model");
const Captain = require("../models/captain.model");
const Order = require("../models/order.model");
const User = require("../models/user.model");
const { getMetrics } = require("../services/analytics.service");

const database = `getcylinder_test_${randomUUID().replaceAll("-", "")}`;
const password = "Integration-only password 8";
const assets = new Set();
const payments = new Map();
let server;
let socketServer;
let base;
let admin;
let branches;
let buyer;
let stranger;
let driver;
let teammate;
let outsider;
let orderSequence = 0;

function hmac(body, secret = process.env.RAZORPAY_KEY_SECRET) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

async function api(path, { token, method = "GET", body, headers = {} } = {}) {
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] ??= "application/json";
  const response = await fetch(base + path, {
    method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
  return { status: response.status, data, headers: response.headers };
}

async function call(status, path, options) {
  const result = await api(path, options);
  assert.equal(result.status, status, `${options?.method ?? "GET"} ${path} ${JSON.stringify(result.data)}`);
  return result.data;
}

function post(status, path, token, body = {}) {
  return call(status, path, { token, body, method: "POST" });
}

function profile(email) {
  return {
    firstName: "Integration", lastName: "Account", email, password,
    address: "Integration delivery address", contactNumber: "9999999999",
  };
}

async function login(role, email) {
  const data = await post(200, `/${role}s/login`, null, { email, password });
  assert.equal(data[role].password, undefined);
  assert.equal(data[role].socketId, undefined);
  return { ...data[role], token: data.token };
}

function trackEvent(socket, event) {
  return once(socket, event, { signal: AbortSignal.timeout(4000) }).then(([data]) => data);
}

function socket(token) {
  const client = connectSocket(base, { auth: { token }, reconnection: false, transports: ["websocket"], autoConnect: false });
  assets.add(client);
  return client;
}

async function connected(token) {
  const client = socket(token);
  const ready = trackEvent(client, "connect");
  client.connect();
  await ready;
  return client;
}

before(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017", {
    dbName: database,
    serverSelectionTimeoutMS: 5000,
  });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));

  server = createServer(app);
  socketServer = initializeSocket(server);
  app.set("io", socketServer);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
  const { firstName, lastName, email, address, contactNumber } = profile("admin@example.test");
  admin = await Admin.create({
    name: { firstName, lastName }, email, address, contactNumber, password: await Admin.hashPassword(password),
  });
}, { timeout: 15000 });

after(async () => {
  for (const client of assets) client.disconnect();
  if (socketServer) await socketServer.close();
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("integration: all three roles, order transitions and provider boundaries", { timeout: 45000 }, async (suite) => {
  suite.mock.method(axios, "get", async (url, options) => {
    assert.match(url, /^https:\/\/maps\.googleapis\.com\//);
    assert.equal(options.params.key, process.env.GOOGLE_MAPS_API);
    if (url.endsWith("staticmap")) {
      assert.equal(options.responseType, "arraybuffer");
      assert.equal(options.params.markers.length, 2);
      return { data: Buffer.from("tracking image fixture"), headers: { "content-type": "image/png" } };
    }
    if (url.includes("/directions/")) return { data: { status: "ZERO_RESULTS" } };
    if (url.includes("distancematrix")) {
      const elements = options.params.destinations.split("|").map((address) => {
        const distance = address.includes("Near") ? 300 : 1500;
        return { status: "OK", distance: { value: distance }, duration: { value: 60 } };
      });
      return { data: { status: "OK", rows: [{ elements }] } };
    }
    if (url.includes("autocomplete")) {
      return { data: { status: "OK", predictions: [{ description: "Near address" }] } };
    }
    if (options.params.latlng === "21,81") {
      return { data: { status: "REQUEST_DENIED", error_message: "Enable billing for fixture project" } };
    }
    return { data: { status: "OK", results: [{
      formatted_address: "Integration delivery address", geometry: { location: { lat: 21.25, lng: 81.62 } },
    }] } };
  });

  suite.mock.method(axios, "request", async (config) => {
    assert.equal(config.auth.password, process.env.RAZORPAY_KEY_SECRET);
    assert.match(config.url, /^https:\/\/api\.razorpay\.com\/v1\//);
    if (config.method === "POST") {
      assert.match(config.data.receipt, /^[a-f0-9]{24}$/);
      await new Promise((resolve) => setTimeout(resolve, 80));
      return { data: { id: `order_fixture${++orderSequence}`, amount: config.data.amount, currency: config.data.currency } };
    }
    const payment = payments.get(config.url.split("/").at(-1));
    assert.ok(payment);
    return { data: payment };
  });

  await suite.test("admin validates the password, creates branches and initializes price", async () => {
    await call(200, "/health");
    await post(401, "/admins/login", undefined, { email: admin.email, password: "Wrong password" });
    const legacyAdminToken = jwt.sign({ _id: admin.id }, process.env.JWT_SECRET, { expiresIn: "1h" });
    await call(401, "/admins/profile", { token: legacyAdminToken });
    admin = await login("admin", admin.email);
    const invalid = await api("/admins/login", { method: "POST", body: { email: "invalid", password: { value: "hidden" } } });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.data.errors.every((error) => !Object.hasOwn(error, "value")));
    await post(400, "/admins/setPrice", admin.token, { price: "-1" });
    await post(400, "/admins/setPrice", admin.token, { price: { amount: 800 } });
    assert.equal((await post(200, "/admins/setPrice", admin.token, { price: "850.25" })).price, "850.25");
    branches = await Promise.all(["Far", "Near"].map(async (name) =>
      (await post(201, "/admins/branches", admin.token, {
        branchName: name, branchAddress: `${name} address`, contactNumber: "9999999999",
      })).branch));
    assert.equal((await call(200, "/captains/get-branches")).branches.length, 2);
    assert.deepEqual(await call(200, "/maps/get-suggestions?input=near", { token: admin.token }), ["Near address"]);
    const cookie = await api("/admins/login", { method: "POST", body: { email: admin.email, password } });
    assert.match(cookie.headers.get("set-cookie"), /HttpOnly.*SameSite=Strict/i);
    const cookieHeader = cookie.headers.get("set-cookie").split(";")[0];
    await call(200, "/admins/profile", { headers: { Cookie: cookieHeader } });
    await call(403, "/admins/setPrice", {
      method: "POST", body: { price: 100 }, headers: { Cookie: cookieHeader, Origin: "https://outside.example" },
    });
  });

  await suite.test("customer and captain registration, role isolation and Maps", async () => {
    const buyerEmail = "buyer@example.test";
    const created = await post(201, "/users/register", null, profile(buyerEmail));
    assert.equal(created.user.branch, branches[1]._id);
    assert.equal(created.user.password, undefined);
    await post(201, "/users/register", null, profile("other@example.test"));
    await post(409, "/users/register", null, profile(buyerEmail.toUpperCase()));
    buyer = await login("user", buyerEmail.toUpperCase());
    stranger = await login("user", "other@example.test");

    const captainSignup = (email, branch) => ({ ...profile(email), branch, signupCode: process.env.CAPTAIN_SIGNUP_CODE });
    await post(403, "/captains/register", null, { ...captainSignup("denied@example.test", branches[1]._id), signupCode: "wrong" });
    await post(400, "/captains/register", null, captainSignup("badbranch@example.test", new mongoose.Types.ObjectId().toString()));
    for (const [name, branch] of [["driver", branches[1]], ["teammate", branches[1]], ["outsider", branches[0]]]) {
      const created = await post(201, "/captains/register", null, captainSignup(`${name}@example.test`, branch._id));
      assert.equal(created.captain.password, undefined);
    }
    driver = await login("captain", "driver@example.test");
    teammate = await login("captain", "teammate@example.test");
    outsider = await login("captain", "outsider@example.test");

    await call(401, "/admins/orders", { token: buyer.token });
    await call(401, "/users/profile", { token: outsider.token });
    await call(401, "/captains/profile", { token: admin.token });
    const legacy = jwt.sign({ _id: buyer._id }, process.env.JWT_SECRET, { expiresIn: "1h" });
    assert.equal((await call(200, "/users/profile", { token: legacy }))._id, buyer._id);
    await call(401, "/users/profile", { token: jwt.sign({ _id: branches[0]._id, role: "user" }, process.env.JWT_SECRET, { expiresIn: "1h" }) });
    assert.deepEqual(await call(200, "/maps/get-coordinates?address=near", { token: driver.token }), { lat: 21.25, lng: 81.62 });
    await call(400, "/maps/get-address-from-coordinate?lat=105&lng=81.62");
    assert.equal(await call(200, "/maps/get-address-from-coordinate?lat=21.25&lng=81.62"), "Integration delivery address");
    const denied = await call(502, "/maps/get-address-from-coordinate?lat=21&lng=81");
    assert.match(denied.message, /Google Maps billing/u);
    assert.doesNotMatch(denied.message, /fixture project/u);
    await call(404, "/users/get-otp", { token: buyer.token });
  });

  await suite.test("concurrent booking, captain assignment, location, OTP, captured payment and idempotency", async () => {
    const guest = socket(undefined);
    const refused = trackEvent(guest, "connect_error");
    guest.connect();
    assert.equal((await refused).message, "Unauthorized");

    const userSocket = await connected(buyer.token);
    const captainSocket = await connected(driver.token);
    const branchEvent = trackEvent(captainSocket, "order_made");
    const outcomes = await Promise.all([
      api("/users/orders", { method: "POST", token: buyer.token, body: { totalAmount: 1, branch: branches[0]._id } }),
      api("/users/orders", { method: "POST", token: buyer.token, body: {} }),
    ]);
    assert.deepEqual(outcomes.map(({ status }) => status).sort(), [201, 409]);
    await branchEvent;

    const order = outcomes.find(({ status }) => status === 201).data.order;
    assert.equal(order.totalAmount, 850.25);
    assert.equal(order.branch, branches[1]._id);
    assert.match(order.deliveryOTP, /^\d{6}$/);
    assert.equal(await call(200, `/users/get-otp?orderId=${order._id}`, { token: buyer.token }), order.deliveryOTP);
    assert.deepEqual((await call(200, "/captains/assigned-orders", { token: outsider.token })).orders, []);
    const listed = (await call(200, "/captains/assigned-orders", { token: driver.token })).orders[0];
    assert.equal(listed.deliveryOTP, undefined);
    await post(404, "/captains/verifyOtp", outsider.token, { orderId: order._id, otp: order.deliveryOTP });
    await post(404, `/users/orders/${order._id}/cancel`, stranger.token);
    await post(404, "/users/create-order", buyer.token, { orderId: order._id });

    const availability = { method: "PATCH", token: driver.token };
    await call(400, "/captains/availability", { ...availability, body: { acceptingDeliveries: "false" } });
    await call(200, "/captains/availability", { ...availability, body: { acceptingDeliveries: false } });
    await post(409, `/captains/orders/${order._id}/claim`, driver.token);
    await call(200, "/captains/availability", { ...availability, body: { acceptingDeliveries: true } });
    assert.equal((await post(200, `/captains/orders/${order._id}/claim`, driver.token)).order.captain, driver._id);
    const points = { orderId: order._id, customer: { lat: 21.25, lng: 81.62 }, captain: { lat: 21.26, lng: 81.63 } };
    await post(401, "/maps/tracking-image", admin.token, points);
    await post(404, "/maps/tracking-image", stranger.token, points);
    await post(404, "/maps/tracking-image", teammate.token, points);
    await post(400, "/maps/tracking-image", buyer.token, { ...points, customer: { lat: 100, lng: 81 } });
    for (const token of [buyer.token, driver.token]) {
      const response = await fetch(`${base}/maps/tracking-image`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(points),
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "image/png");
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(await response.text(), "tracking image fixture");
    }
    await post(409, `/captains/orders/${order._id}/claim`, teammate.token);
    const routed = trackEvent(userSocket, "locaton_update_from_captain_throught_server");
    const location = { orderId: order._id, locationData: { lat: 21.25, lng: 81.62 } };
    const rejected = await userSocket.timeout(4000).emitWithAck("location_update_from_captain_for_server", location);
    assert.deepEqual(rejected, { accepted: false });
    const accepted = await captainSocket.timeout(4000).emitWithAck("location_update_from_captain_for_server", location);
    assert.deepEqual(accepted, { accepted: true });
    assert.deepEqual((await routed).locationData, location.locationData);

    const reached = trackEvent(userSocket, "otp_verified");
    const wrongOtp = order.deliveryOTP === "100000" ? "100001" : "100000";
    await post(400, "/captains/verifyOtp", driver.token, { orderId: order._id, otp: wrongOtp });
    await post(404, "/captains/verifyOtp", teammate.token, { orderId: order._id, otp: order.deliveryOTP });
    await post(200, "/captains/verifyOtp", driver.token, { orderId: order._id, otp: order.deliveryOTP });
    assert.equal((await reached).orderId, order._id);
    assert.equal((await call(200, "/users/orders/current", { token: buyer.token })).order.deliveryStatus, "reached");
    await post(409, "/captains/verifyOtp", driver.token, { orderId: order._id, otp: order.deliveryOTP });
    await post(409, `/users/orders/${order._id}/cancel`, buyer.token);

    const checkouts = await Promise.all([1, 2].map(() =>
      api("/users/create-order", { token: buyer.token, method: "POST", body: { orderId: order._id } })));
    assert.ok(checkouts.some((result) => result.status === 200));
    assert.ok(checkouts.every((result) => [200, 409].includes(result.status)));
    const checkout = checkouts.find((result) => result.status === 200).data;
    assert.equal(orderSequence, 1);
    assert.equal(checkout.amount, 85025);
    assert.deepEqual(await post(200, "/users/create-order", buyer.token, { orderId: order._id }), checkout);
    const captured = {
      id: "pay_fixture1", order_id: checkout.orderId, amount: checkout.amount,
      currency: "INR", status: "authorized", amount_refunded: 0,
    };
    payments.set(captured.id, captured);
    const payment = {
      razorpay_order_id: checkout.orderId, razorpay_payment_id: captured.id,
      razorpay_signature: hmac(`${checkout.orderId}|${captured.id}`),
    };
    await post(404, "/users/verify", stranger.token, payment);
    await post(400, "/users/verify", buyer.token, { ...payment, razorpay_signature: "a".repeat(64) });
    await post(409, "/users/verify", buyer.token, payment);
    captured.status = "captured";
    captured.amount = 900;
    await post(409, "/users/verify", buyer.token, payment);
    captured.amount = checkout.amount;
    const customerPaid = trackEvent(userSocket, "payment_completed");
    const captainPaid = trackEvent(captainSocket, "payment_completed");
    assert.equal((await post(200, "/users/verify", buyer.token, payment)).success, true);
    assert.equal((await customerPaid).orderId, order._id);
    assert.equal((await captainPaid).orderId, order._id);
    await post(200, "/users/verify", buyer.token, payment);
    await post(409, `/users/orders/${order._id}/cancel`, buyer.token);
    const persisted = await Order.findById(order._id).select("+activeBooking");
    assert.equal(persisted.deliveryStatus, "delivered");
    assert.equal(persisted.paymentStatus, "paid");
    assert.equal(persisted.activeBooking, undefined);
    const history = await call(200, "/captains/history", { token: driver.token });
    assert.equal(history.orders[0]._id, order._id);
    assert.equal(history.orders[0].deliveryOTP, undefined);
    assert.deepEqual((await call(200, "/captains/history", { token: teammate.token })).orders, []);
    assert.equal((await call(200, "/users/orders/current", { token: buyer.token })).order, null);
  });

  await suite.test("legacy orders, OTP limit, cancellation and signed webhook reconciliation", async () => {
    const legacy = await Order.create({
      user: buyer._id, branch: branches[1]._id, totalAmount: 99, shippingAddress: "Legacy address",
      deliveryOTP: "123456",
    });
    await post(409, "/users/orders", buyer.token);
    await call(409, "/users/delete", { method: "DELETE", token: buyer.token });
    const wrong = { orderId: legacy.id, otp: "654321" };
    for (let index = 0; index < 5; index += 1) await post(400, "/captains/verifyOtp", driver.token, wrong);
    await post(429, "/captains/verifyOtp", driver.token, { orderId: legacy.id, otp: "123456" });
    await Order.updateOne({ _id: legacy._id }, { $set: { otpWindowEnds: new Date(0) } });
    await post(200, "/captains/verifyOtp", driver.token, { orderId: legacy.id, otp: "123456" });

    const { orderId, amount } = await post(200, "/users/create-order", buyer.token, { orderId: legacy.id });
    const event = { event: "payment.captured", payload: { payment: { entity: {
      id: "pay_fixture2", order_id: orderId, amount, currency: "INR", status: "captured", amount_refunded: 0,
    } } } };
    const raw = JSON.stringify(event);
    await call(400, "/payments/webhook", { method: "POST", body: raw });
    const request = {
      method: "POST", body: raw,
      headers: { "X-Razorpay-Signature": hmac(raw, process.env.RAZORPAY_WEBHOOK_SECRET) },
    };
    await call(204, "/payments/webhook", request);
    await call(204, "/payments/webhook", request);
    assert.equal((await Order.findById(legacy._id)).paymentStatus, "paid");

    const cancelled = (await post(201, "/users/orders", buyer.token)).order;
    await post(200, `/users/orders/${cancelled._id}/cancel`, buyer.token);
    await post(200, `/users/orders/${cancelled._id}/cancel`, buyer.token);
    await post(409, "/captains/verifyOtp", driver.token, { orderId: cancelled._id, otp: cancelled.deliveryOTP });
    await post(404, "/users/create-order", buyer.token, { orderId: cancelled._id });
  });

  await suite.test("admin lists, paid revenue and Gemini service contract", async (check) => {
    const users = await call(200, "/admins/users", { token: admin.token });
    assert.equal(users.length, 2);
    assert.ok(users.every((user) => user.password === undefined));
    assert.equal((await call(200, "/admins/captains", { token: admin.token })).length, 3);
    const orders = await call(200, "/admins/orders", { token: admin.token });
    assert.ok(orders.every((order) => order.deliveryOTP === undefined));
    assert.equal(orders.length, 3);
    const metrics = await getMetrics();
    assert.deepEqual(await call(200, "/admins/metrics", { token: admin.token }), metrics);
    await call(401, "/admins/metrics", { token: buyer.token });
    assert.equal((await call(200, "/admins/branches", { token: admin.token })).branches.length, 2);
    assert.equal((await call(200, "/admins/price", { token: admin.token })).price, "850.25");
    assert.deepEqual(metrics.totals[0], {
      orders: 3, delivered: 2, cancelled: 1, pending: 0, awaitingPayment: 0, paidRevenueInr: 949.25,
    });
    assert.equal(metrics.monthlyRevenue[0].paidRevenueInr, 949.25);
    delete process.env.GEMINI_API_KEY;
    await call(503, "/admins/getBusinessInsights", { token: admin.token });
    process.env.GEMINI_API_KEY = "gemini-integration-test";
    await post(400, "/admins/askAnalytics", admin.token, { question: "   " });
    check.mock.method(axios, "post", async (url, data, options) => {
      assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\//);
      assert.equal(options.headers["x-goog-api-key"], process.env.GEMINI_API_KEY);
      const context = JSON.parse(data.contents[0].parts[0].text);
      assert.equal(context.metrics.totals[0].paidRevenueInr, 949.25);
      assert.doesNotMatch(JSON.stringify(context), /buyer@example|123456|Integration delivery address/);
      return { data: { candidates: [{ content: { parts: [{ text: "Paid revenue was ₹949.25." }] } }] } };
    });
    assert.equal((await call(200, "/admins/getBusinessInsights", { token: admin.token })).insights, "Paid revenue was ₹949.25.");
    assert.equal((await post(200, "/admins/askAnalytics", admin.token, { question: "What is paid revenue?" })).answer, "Paid revenue was ₹949.25.");
  });

  await suite.test("logout revokes HTTP and Socket.IO sessions and deletion preserves order history", async () => {
    const current = await connected(stranger.token);
    const disconnected = trackEvent(current, "disconnect");
    await post(200, "/users/logout", stranger.token);
    await disconnected;
    await call(401, "/users/profile", { token: stranger.token });
    const revoked = socket(stranger.token);
    const refused = trackEvent(revoked, "connect_error");
    revoked.connect();
    assert.equal((await refused).message, "Unauthorized");
    const repeat = await login("user", stranger.email);
    await call(200, "/users/delete", { method: "DELETE", token: repeat.token });
    assert.equal(await User.exists({ _id: repeat._id }), null);
    await call(200, "/users/delete", { method: "DELETE", token: buyer.token });
    assert.equal(await Order.countDocuments({ user: buyer._id }), 3);
    await post(200, "/captains/logout", driver.token);
    await call(401, "/captains/profile", { token: driver.token });
    assert.equal(await Captain.countDocuments(), 3);
    await Admin.updateOne({ _id: admin._id }, { $inc: { sessionVersion: 1 } });
    await call(401, "/admins/profile", { token: admin.token });
    assert.equal((await login("admin", admin.email))._id, admin._id);
  });

  await suite.test("operator password recovery repairs legacy admin credentials and invalidates captain sessions", async () => {
    const target = new URL(process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017");
    target.pathname = `/${database}`;
    const run = promisify(execFile);
    const nextPassword = "Operator recovery fixture password 9";
    const cli = (script, args, env) => run(process.execPath, [resolve(__dirname, "..", "scripts", script), ...args], {
      env: { ...process.env, DB_CONNECT: target.href, ...env }, timeout: 7000,
    });

    await Admin.updateOne({ _id: admin._id }, { $set: { password: "legacy fixture without bcrypt" } });
    await post(401, "/admins/login", null, { email: admin.email, password });
    await cli("provision-admin.js", ["--reset-password"], { ADMIN_EMAIL: admin.email, ADMIN_PASSWORD: nextPassword });
    assert.equal((await post(200, "/admins/login", null, { email: admin.email, password: nextPassword })).admin._id, admin._id);

    const legacy = jwt.sign({ _id: teammate._id, role: "captain" }, process.env.JWT_SECRET, { expiresIn: "1h" });
    await call(200, "/captains/profile", { token: legacy });
    await cli("reset-captain-password.js", [], { CAPTAIN_EMAIL: teammate.email, CAPTAIN_PASSWORD: nextPassword });
    await call(401, "/captains/profile", { token: legacy });
    await call(401, "/captains/profile", { token: teammate.token });
    await post(401, "/captains/login", null, { email: teammate.email, password });
    const recovered = await post(200, "/captains/login", null, { email: teammate.email, password: nextPassword });
    assert.equal(recovered.captain._id, teammate._id);
    await call(200, "/captains/profile", { token: recovered.token });
  });
});
