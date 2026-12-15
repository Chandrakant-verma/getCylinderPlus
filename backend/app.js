const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const mongoose = require("mongoose");
const { clientOrigins } = require("./config");
const { handle } = require("./middlewares/request.middleware");
const { receiveWebhook } = require("./controllers/payment.controller");
const HttpError = require("./services/errors");
const telemetry = require("./services/telemetry");

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY_HOPS) app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS));

const origins = clientOrigins();
app.use(telemetry.middleware);
app.use(cors({ origin: origins, credentials: true }));
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && !origins.includes(origin) && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    return res.status(403).json({ message: "Origin is not allowed" });
  }
  return next();
});
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "no-referrer");
  next();
});

app.post("/payments/webhook", express.raw({ type: "application/json", limit: "64kb" }), handle(receiveWebhook));
app.use(express.json({ limit: "32kb" }));
app.use(express.urlencoded({ extended: false, limit: "32kb" }));
app.use(cookieParser());

app.get("/", (req, res) => res.json({ service: "getCylinder+" }));
app.get("/live", (req, res) => res.json({ status: "alive" }));
app.get("/ready", handle(async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ status: "unavailable" });
    await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 1000 });
    return res.json({ status: "ready" });
  } catch { return res.status(503).json({ status: "unavailable" }); }
}));
app.get("/health", (req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable" });
});

const { supportRoutes } = require("./routes/support.routes");
app.use("/users/support", supportRoutes("user"));
app.use("/admins/support", supportRoutes("admin"));
app.use("/users/assistant", require("./routes/assistant.routes"));
app.use("/admins/inventory", require("./routes/inventory.routes"));
app.use("/admins/intelligence", require("./routes/intelligence.routes"));
app.use("/admins/knowledge", require("./routes/knowledge.routes"));
app.use("/users", require("./routes/user.routes"));
app.use("/captains", require("./routes/captain.routes"));
app.use("/maps", require("./routes/maps.routes"));
app.use("/admins", require("./routes/admin.routes"));
app.use("/notifications", require("./routes/notification.routes"));
app.use((req, res) => res.status(404).json({ message: "Route not found" }));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
  if (error.code === 50) return res.status(503).json({ message: "The database query took too long. Try again with narrower filters." });
  if (error.code === 11000) return res.status(409).json({ message: "A matching record already exists" });
  if (error.type === "entity.too.large") return res.status(413).json({ message: "Request is too large" });
  if (error instanceof SyntaxError && error.status === 400) {
    return res.status(400).json({ message: "Invalid request body" });
  }
  console.error(JSON.stringify({ event: "http_error", requestId: req.requestId, error: error.name }));
  return res.status(500).json({ message: "Internal server error" });
});

module.exports = app;
