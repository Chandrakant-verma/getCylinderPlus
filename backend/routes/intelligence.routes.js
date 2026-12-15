const { Router } = require("express");
const { body, param, query } = require("express-validator");
const { authAdmin } = require("../middlewares/auth.middleware");
const { handle, validate, limit } = require("../middlewares/request.middleware");
const { AdminConversation, AiRun } = require("../models/assistant.models");
const { createConversationStore } = require("../services/assistant/conversations");
const { createConversationRoutes } = require("./assistant.routes");
const { answer, prepare } = require("../services/intelligence/copilot");
const lookup = require("../services/intelligence/access");
const { presets } = require("../services/intelligence/periods");
const { definitions } = require("../services/intelligence/definitions");
const { snapshot, counters } = require("../services/intelligence/metrics");
const { forecastDemand, anomalies, performanceMetrics } = require("../services/intelligence/series");
const { families } = require("../services/intelligence/anomalies");
const { validatedSelection } = require("../services/intelligence/tools");
const artifacts = require("../services/intelligence/artifacts");
const exporter = require("../services/intelligence/export");
const HttpError = require("../services/errors");

const router = Router();
router.use(authAdmin);
router.use(limit(105, 60000, (req) => `intelligence:${req.admin.id}`));
const access = (req) => lookup.scope(req.session.account);
const horizon = query("horizon").optional().isString().bail().isIn(["7", "14", "30"]).toInt();
const kind = param("kind").isIn(["insights", "reports"]);
const id = param("id").isMongoId();
const artifactKind = (req) => req.params.kind === "reports" ? "report" : "insight";

function filters(values, ignored) {
  return validatedSelection(Object.fromEntries(Object.entries(values).filter(([key]) => !ignored.includes(key))));
}

router.get("/options", handle(async (req, res) => res.json({
  branches: await lookup.branchChoices(access(req)), presets, reports: artifacts.reports, definitions,
})));
router.get("/overview", query("refresh").optional().isIn(["1"]), validate, handle(async (req, res) => {
  res.json(await snapshot(access(req), filters(req.query, ["refresh"]), { refresh: req.query.refresh === "1" }));
}));
router.get("/forecast", horizon, validate, handle(async (req, res) => {
  res.json(await forecastDemand(access(req), filters(req.query, ["horizon"]), req.query.horizon ?? 7));
}));
router.get("/anomalies", query("metric").optional().isIn(Object.keys(families)), validate, handle(async (req, res) => {
  res.json(await anomalies(access(req), filters(req.query, ["metric"]), req.query.metric));
}));
router.get("/observability", handle(async (req, res) => {
  const since = new Date(Date.now() - 7 * 86400000);
  const admin = access(req);
  const [runs, feedback] = await Promise.all([
    AiRun.aggregate([{ $match: { role: "admin", createdAt: { $gte: since } } }, { $group: {
      _id: "$outcome", count: { $sum: 1 }, meanMs: { $avg: "$latency" }, meanGenerationMs: { $avg: "$generation" },
      meanToolMs: { $avg: "$tools" }, meanRetrievalMs: { $avg: "$retrieval" }, inputTokens: { $sum: "$inputTokens" }, outputTokens: { $sum: "$outputTokens" },
    } }]).option({ maxTimeMS: 4000 }),
    AdminConversation.aggregate([{ $match: { owner: req.admin._id, scopeKey: admin.fingerprint, "turns.feedback.at": { $gte: since } } },
      { $unwind: "$turns" }, { $match: { "turns.feedback.at": { $gte: since } } },
      { $group: { _id: "$turns.feedback.value", count: { $sum: 1 } } }]).option({ maxTimeMS: 4000 }),
  ]);
  res.json({ analytics: { ...counters, cacheHitRate: counters.reads ? counters.hits / counters.reads : null },
    series: performanceMetrics, artifacts: artifacts.metrics, runs, feedback, since });
}));

router.get("/:kind(insights|reports)", [kind, query("page").optional().isString().bail().isInt({ min: 1, max: 100 }).toInt()], validate,
  handle(async (req, res) => res.json(await artifacts.list(access(req), artifactKind(req), req.query.page ?? 1))));
router.post("/:kind(insights|reports)", [kind, body("requestId").isUUID(4),
  body("type").optional().isIn(Object.keys(artifacts.reports)), body("selection").optional().isObject(),
  body("horizon").optional().custom((value) => [7, 14, 30].includes(value))], validate,
handle(async (req, res) => {
  const row = await artifacts.create(access(req), artifactKind(req), req.body);
  res.status(row.status === "processing" ? 202 : 201).json(row);
}));
router.get("/:kind(insights|reports)/:id", [kind, id], validate,
  handle(async (req, res) => res.json(await artifacts.get(access(req), artifactKind(req), req.params.id))));
router.delete("/:kind(insights|reports)/:id", [kind, id], validate, handle(async (req, res) => {
  await artifacts.remove(access(req), artifactKind(req), req.params.id);
  res.sendStatus(204);
}));
router.get("/reports/:id/download/:format", [id, param("format").isIn(["csv", "pdf"])], validate, handle(async (req, res) => {
  const report = await artifacts.get(access(req), "report", req.params.id);
  if (report.status !== "ready" || !report.result) throw new HttpError(409, "The report is not ready for download");
  const extension = req.params.format;
  res.attachment(`getcylinder-${report.type}-${report.result.period.from}.${extension}`);
  if (extension === "csv") return res.type("text/csv").send(exporter.csv(report));
  return res.type("application/pdf").send(await exporter.pdf(report, artifacts.reports[report.type]));
}));

const conversations = createConversationStore({
  collection: AdminConversation, role: "admin", getScopeKey: (account) => lookup.scope(account).fingerprint, prepare, generate: answer,
});
router.use(createConversationRoutes({ store: conversations, owner: (req) => req.session.account,
  options: (req) => validatedSelection(req.body.selection ?? {}) }));

module.exports = router;
