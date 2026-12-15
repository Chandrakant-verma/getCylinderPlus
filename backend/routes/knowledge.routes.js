const { Router } = require("express");
const { body, param, query } = require("express-validator");
const { authAdmin } = require("../middlewares/auth.middleware");
const { handle, validate } = require("../middlewares/request.middleware");
const knowledge = require("../services/assistant/knowledge");
const { categories, audiences } = require("../services/assistant/content");
const { sources } = require("../services/assistant/settings");

const router = Router();
const version = param("id").isMongoId();
router.use(authAdmin);
router.get("/metadata", (req, res) => res.json({ categories, audiences, sources }));
router.get("/", [
  query("search").optional().isString().bail().trim().isLength({ max: 80 }),
  query("page").optional().isString().bail().isInt({ min: 1, max: 100 }).toInt(),
], validate, handle(async (req, res) => res.json(await knowledge.listVersions(req.query))));
router.get("/:id", version, validate, handle(async (req, res) => res.json(await knowledge.getVersion(req.params.id))));
router.post("/", body().isObject(), validate, handle(async (req, res) => {
  const row = await knowledge.saveDraft(req.body);
  res.status(201).json(await knowledge.getVersion(row.id));
}));
router.post("/:id/publish", [version, body("reviewApproved").optional().isBoolean({ strict: true })], validate,
  handle(async (req, res) => res.json(await knowledge.publish(req.params.id, {
    actorId: req.session.account._id, reviewApproved: req.body?.reviewApproved === true,
  }))));
router.post("/:id/archive", version, validate, handle(async (req, res) => res.json(await knowledge.archive(req.params.id))));

module.exports = router;
