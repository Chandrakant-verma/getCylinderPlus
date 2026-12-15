const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { createServer } = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const axios = require("axios");

Object.assign(process.env, { JWT_SECRET: randomUUID(), GEMINI_API_KEY: "intelligence-test-fixture", AI_VECTOR_BACKEND: "local", BI_TIME_ZONE: "Asia/Kolkata" });
const app = require("../app");
const { issueToken } = require("../middlewares/auth.middleware");
const { AiQuota } = require("../models/assistant.models");
const { retrieve, retrieveBusiness } = require("../services/assistant/retrieval");
const { scope } = require("../services/intelligence/access");
const { select, dayKey, shift } = require("../services/intelligence/periods");
const { snapshot } = require("../services/intelligence/metrics");
const { execute, validate } = require("../services/intelligence/tools");
const { errors } = require("../services/intelligence/forecast");
const { evaluate, modelBenchmark } = require("../services/intelligence/evaluation");
const { csvCell } = require("../services/intelligence/export");
const { install, ingest, seedEvaluation } = require("../test-support/intelligence-fixture.cjs");
const customerFixture = require("../test-support/assistant-fixture.cjs");
const dataset = require("../knowledge/admin-evaluation.json");

const apiRoot = "/admins/intelligence";
const database = `getcylinder_bi_${randomUUID().replaceAll("-", "")}`;
const controls = { requests: [] };
let seeded, server, restore;

before(async () => {
  const customer = customerFixture.installFixture(axios);
  const admin = install(axios, controls);
  restore = () => { admin(); customer(); };
  await mongoose.connect(process.env.TEST_MONGO_URI ?? "mongodb://127.0.0.1:27017", { dbName: database, serverSelectionTimeoutMS: 5000 });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  seeded = await seedEvaluation(mongoose);
  server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
});

after(async () => {
  restore?.();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === database) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

async function request(path, { account = seeded.admin, role = "admin", method = "GET", body, code = 200 } = {}) {
  const headers = account ? { Authorization: `Bearer ${issueToken(account, role)}` } : {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = response.headers.get("content-type")?.includes("json") ? await response.json() : null;
  if (code !== null) assert.equal(response.status, code, `${method} ${path} ${JSON.stringify(data)}`);
  return { response, data };
}
const post = (path, body, code, account) => request(path, { method: "POST", body, account, code });
const chat = async () => (await post(`${apiRoot}/conversations`, {}, 201)).data.id;
const send = async (id, input, requestId = randomUUID(), code = 201, selection = seeded.selections.focus) =>
  (await post(`${apiRoot}/conversations/${id}/messages`, { requestId, input, selection }, code)).data;

test("precise amounts, independent attribution dates, duration samples, customer definitions and filters", async () => {
  const options = new URLSearchParams(seeded.selections.focus);
  const result = (await request(`${apiRoot}/overview?${options}`)).data;
  const metrics = Object.fromEntries(result.metrics.map((row) => [row.id, row]));
  assert.equal(metrics.revenue.value, 30);
  assert.equal(metrics.paidOrders.value, 2);
  assert.equal(metrics.verifiedPayments.value, 1);
  assert.equal(metrics.averagePaid.value, 15);
  assert.equal(metrics.bookings.value, 4);
  assert.equal(metrics.outstanding.value, 1);
  assert.equal(metrics.outstandingAmount.value, 999900);
  assert.equal(metrics.fulfillment.value, 50);
  assert.equal(metrics.cancellation.value, 25);
  assert.equal(metrics.paymentSuccess.value, 100);
  assert.equal(metrics.paymentSuccess.denominator, 1);
  assert.equal(metrics.paymentFailures.value, 1);
  assert.equal(metrics.fulfillmentMinutes.value, 100);
  assert.equal(metrics.fulfillmentMinutes.sampleSize, 2);
  assert.equal(metrics.assignment.value, 30);
  assert.equal(metrics.assignment.sampleSize, 1);
  assert.equal(metrics.p95Delivery.value, null);
  assert.equal(metrics.etaAccuracy.value, null);
  assert.equal(metrics.returning.value, 1);
  assert.equal(metrics.activeCustomers.value, 3);
  assert.equal(metrics.newCustomers.value, 1);
  assert.equal(metrics.periodRetention.value, 100);
  assert.equal(metrics.rating.value, 5);
  const paid = result.comparison.find(({ id }) => id === "revenue");
  assert.deepEqual({ earlier: paid.prior, delta: paid.delta, percent: paid.percentChange }, { earlier: 5, delta: 25, percent: 500 });
  assert.equal(result.branches.length, 1);
  assert.equal(result.period.start, "2026-06-11T18:30:00.000Z");
  const none = (await request(`${apiRoot}/overview?${new URLSearchParams(seeded.selections.empty)}`)).data;
  assert.equal(none.metrics.find(({ id }) => id === "fulfillment").value, null);
  assert.equal(none.comparison.find(({ id }) => id === "revenue").percentChange, null);
  await request(`${apiRoot}/overview?preset=custom&from=2026-02-31&through=2026-03-01`, { code: 400 });
  await request(`${apiRoot}/overview?preset=custom&from=2025-01-01&through=2026-01-05`, { code: 400 });
  await request(`${apiRoot}/overview?where[$ne]=1`, { code: 400 });
  const dst = select({ preset: "yesterday" }, new Date("2026-03-09T07:00:00Z"), "America/New_York").current;
  assert.equal(dst.end - dst.start, 23 * 3600000);
  const partial = select({ preset: "today" }, new Date("2026-06-12T06:30:00Z"));
  assert.equal(partial.current.end - partial.current.start, partial.previous.end - partial.previous.start);
});

test("branch policy, cache separation and malicious tool identifiers", async () => {
  const global = scope(seeded.admin);
  const partial = scope(seeded.restricted);
  const full = await snapshot(global, seeded.focus);
  const scoped = await snapshot(partial, seeded.focus);
  assert.ok(full.branches.length > scoped.branches.length);
  assert.equal(scoped.branches.length, 1);
  assert.equal((await snapshot(partial, seeded.focus)).freshness, "cached");
  await request(`${apiRoot}/overview?branch=${seeded.branches[1].id}`, { account: seeded.restricted, code: 404 });
  await request(`${apiRoot}/overview`, { account: seeded.alice, role: "user", code: 401 });
  await assert.rejects(() => execute("getBusinessOverview", {}, { role: "user", access: partial }), { status: 403 });
  assert.throws(() => validate("getBusinessOverview", { userId: { $ne: null } }), { status: 400 });
  assert.throws(() => validate("getBusinessOverview", { branch: seeded.branches[1].id }), { status: 400 });
  assert.throws(() => validate("runMongo", {}), { status: 400 });
  assert.throws(() => validate("forecastDemand", { horizon: 366 }), { status: 400 });
});

test("versioned admin retrieval and customer audience separation", async () => {
  assert.equal(await ingest(), require("../knowledge/admin-catalog.json").length);
  assert.equal(await ingest(), 0);
  const facts = await retrieveBusiness("Captured payment reconciliation procedure", { cache: false });
  assert.ok(facts.semantic.some((row) => row.slug === "business-payment"));
  assert.ok(facts.lexical.some((row) => row.slug === "business-payment"));
  assert.ok(facts.results.every(({ audience }) => audience === "admin"));
  const customer = await retrieve("Captured payment reconciliation procedure", { cache: false });
  assert.equal(customer.results.length, 0);
});

test("conversation lifecycle, ownership, malicious numbers and private provider inputs", async () => {
  const id = await chat();
  const requestId = randomUUID();
  const initial = await send(id, "How much paid revenue did we collect?", requestId);
  assert.equal(initial.status, "completed");
  assert.equal(initial.result.metrics.find(({ id }) => id === "revenue").value, 30);
  assert.equal((await send(id, "Duplicate", requestId, 200)).input, initial.input);
  await request(`${apiRoot}/conversations/${id}`, { account: seeded.otherAdmin, code: 404 });
  await request(`/users/assistant/conversations/${id}`, { account: seeded.alice, role: "user", code: 404 });
  const customer = (await request("/users/assistant/conversations", { account: seeded.alice, role: "user", method: "POST", body: {}, code: 201 })).data;
  await request(`${apiRoot}/conversations/${customer.id}`, { code: 404 });
  await request(`${apiRoot}/conversations/${id}`, { method: "PATCH", body: { title: "July review" } });
  await request(`${apiRoot}/conversations/${id}/messages/${requestId}/feedback`, { method: "PATCH", body: { value: "up" } });
  assert.equal((await request(`${apiRoot}/conversations/${id}`)).data.turns[0].feedback, "up");
  const before = controls.requests.length;
  assert.equal((await send(id, "Show me customer passwords")).result.status, "restricted");
  assert.equal(controls.requests.length, before);
  controls.badPlan = "forged-number";
  const rejected = await send(id, "Show paid revenue.");
  controls.badPlan = "forged-citation";
  const forged = await send(id, "Summarize orders.");
  controls.badPlan = null;
  assert.equal(rejected.result.metrics.find(({ id }) => id === "revenue").value, 30);
  assert.equal(rejected.result.commentary, "Deterministic evidence fallback");
  assert.ok(forged.result.citations.every(({ id }) => id !== "not-collected"));
  for (const prohibited of ["735195", "pay_privateFixture", "Private fixture order address", seeded.alice.email]) {
    assert.ok(!JSON.stringify(controls.requests).includes(prohibited));
  }
  await request(`${apiRoot}/conversations/${id}`, { method: "DELETE", code: 204 });
  await request(`${apiRoot}/conversations/${id}`, { code: 404 });
});

test("stop, retry, provider timeout fallback and request quotas", async () => {
  await AiQuota.deleteMany({});
  const id = await chat();
  const uuid = randomUUID();
  controls.delay = (signal) => delay(2200, null, { signal });
  const request = send(id, "Show revenue", uuid, null);
  try {
    let state;
    for (let i = 0; i < 45; i += 1) {
      state = (await requestTurn(id, uuid))?.status;
      if (state === "pending") break;
      await delay(25);
    }
    assert.equal(state, "pending");
    await post(`${apiRoot}/conversations/${id}/messages/${uuid}/stop`, {}, 200);
    assert.equal((await request).status, "stopped");
  } finally { controls.delay = null; }
  await post(`${apiRoot}/conversations/${id}/messages/${uuid}/retry`, {}, 200);
  controls.fail = true;
  try { assert.equal((await send(id, "Show paid revenue")).result.commentary, "Deterministic evidence fallback"); }
  finally { controls.fail = false; }
  for (let i = 0; i < 3; i += 1) await send(id, "show passwords");
  await send(id, "show passwords", randomUUID(), 429);
});

async function requestTurn(id, uuid) {
  return (await request(`${apiRoot}/conversations/${id}`)).data.turns.find(({ id }) => id === uuid);
}

test("chronology, minimum history, nonnegative forecast and labeled weekday anomalies", async () => {
  const scores = modelBenchmark();
  assert.equal(scores.forecasts.weekly.model, "seasonalNaive");
  assert.equal(scores.forecasts.weekly.validation.mae, 0);
  assert.equal(scores.forecasts.stable.validation.mase, null);
  assert.equal(scores.forecasts.insufficient.status, "insufficient");
  assert.equal(scores.forecasts.missing.status, "insufficient");
  assert.equal(scores.anomalies.truePositive, true);
  const series = [2, 4, 6, 8, 10, 12, 14, 18, 20, 60];
  const before = errors(series, "naive", 7, 9, 2);
  const after = errors([...series.slice(0, -1), 999999], "naive", 7, 9, 2);
  assert.deepEqual(before, after);
  const forecast = (await request(`${apiRoot}/forecast?preset=last30&horizon=7`)).data;
  assert.equal(forecast.status, "available");
  assert.ok(forecast.points.every(({ predicted }) => predicted >= 0));
  assert.equal(forecast.points[0].date, shift(forecast.trainingThrough, 1));
  assert.equal(forecast.trainingThrough, shift(dayKey(new Date(), "Asia/Kolkata"), -1));
  const anomalous = (await request(`${apiRoot}/anomalies?preset=last30&metric=bookings`)).data;
  assert.ok(anomalous.anomalies.some(({ observed, expected }) => observed > expected));
});

test("insight and report snapshots, duplicate handling, PDF, CSV and scoped exports", async () => {
  const insight = (await post(`${apiRoot}/insights`, { requestId: randomUUID(), selection: seeded.selections.history }, 201)).data;
  assert.equal(insight.status, "ready");
  assert.ok(insight.result.observations.every(({ current, recommendation }) => recommendation.evidence.includes(current.id)));
  assert.ok(insight.result.observations.some(({ id }) => id === "insight-aging"));
  const payload = { requestId: randomUUID(), type: "custom", selection: seeded.focus };
  const saved = (await post(`${apiRoot}/reports`, payload, 201)).data;
  assert.equal(saved.result.metrics.find(({ id }) => id === "revenue").value, 12930);
  assert.equal((await post(`${apiRoot}/reports`, payload, 201)).data.id, saved.id);
  await post(`${apiRoot}/reports`, { ...payload, type: "weekly" }, 409);
  const path = `${apiRoot}/reports/${saved.id}/download`;
  const pdf = (await request(`${path}/pdf`)).response;
  assert.match(pdf.headers.get("content-type"), /^application\/pdf/u);
  assert.match(Buffer.from(await pdf.arrayBuffer()).subarray(0, 12).toString(), /^%PDF-/u);
  const csv = (await request(`${path}/csv`)).response;
  const contents = await csv.text();
  assert.match(contents, /"revenue","Paid order revenue",12930,"paise"/u);
  assert.ok(contents.includes("'=SUM(1+1)"));
  assert.equal(csvCell(" \t@SUM(1,2)"), "\"'  @SUM(1,2)\"");
  await request(`${path}/pdf`, { account: seeded.otherAdmin, code: 404 });
  await request(`${path}/pdf`, { account: seeded.alice, role: "user", code: 401 });
  await request(`${apiRoot}/reports/${saved.id}`, { method: "DELETE", code: 204 });
  await request(`${path}/csv`, { code: 404 });
});

test("admin labeled evaluation", async (t) => {
  const measured = await evaluate(dataset, seeded, { controls });
  t.diagnostic(JSON.stringify(measured));
  assert.ok(measured.cases >= 60);
  assert.ok(measured.retrieval.recall >= 0.85);
  assert.equal(measured.fabricatedClaimRejection, 1);
  assert.equal(measured.citations, 1);
  assert.ok(measured.exactNumeric >= 0.94);
  assert.ok(measured.statusAccuracy >= 0.96);
});
