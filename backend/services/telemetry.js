const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");

const http = new Map();
const database = new Map();
const providers = new Map();
const sockets = { connected: 0, opened: 0 };
const seen = new WeakSet();

function add(group, name, duration, failed) {
  const key = group.has(name) || group.size < 96 ? name : "other";
  const metric = group.get(key) ?? { count: 0, errors: 0, totalMs: 0, maxMs: 0 };
  metric.count += 1;
  metric.errors += Number(failed);
  metric.totalMs += duration;
  metric.maxMs = Math.max(metric.maxMs, duration);
  group.set(key, metric);
}

function middleware(req, res, next) {
  const started = performance.now();
  req.requestId = randomUUID();
  res.set("X-Request-ID", req.requestId);
  res.once("finish", () => {
    const elapsed = performance.now() - started;
    const route = typeof req.route?.path === "string" ? (req.baseUrl || "") + req.route.path : "unmatched";
    const failed = res.statusCode >= 500;
    add(http, `${req.method} ${route}`, elapsed, failed);
    if (failed || (process.env.API_LOG_SLOW_MS && elapsed >= Number(process.env.API_LOG_SLOW_MS))) {
      console.error(JSON.stringify({ event: "http_complete", requestId: req.requestId, method: req.method, route, status: res.statusCode, durationMs: Math.round(elapsed) }));
    }
  });
  next();
}

function observeDatabase(client) {
  if (seen.has(client)) return;
  seen.add(client);
  client.on("commandSucceeded", ({ commandName, duration }) => add(database, commandName, duration, false));
  client.on("commandFailed", ({ commandName, duration }) => add(database, commandName, duration, true));
}

async function provider(name, run) {
  const start = performance.now();
  let failed = false;
  try { return await run(); }
  catch (error) { failed = true; throw error; }
  finally { add(providers, name, performance.now() - start, failed); }
}

function socketConnected(socket) {
  sockets.connected += 1;
  sockets.opened += 1;
  socket.once("disconnect", () => { sockets.connected -= 1; });
}

function metrics() {
  return { http: Object.fromEntries(http), database: Object.fromEntries(database), providers: Object.fromEntries(providers),
    sockets: { ...sockets }, gemini: require("./assistant/gemini").providerMetrics,
    inventory: require("./inventory").counters, outbox: require("./notifications.service").workerMetrics };
}

module.exports = { middleware, observeDatabase, provider, socketConnected, metrics };
