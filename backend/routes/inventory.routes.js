const { Router } = require("express");
const { body, param, query } = require("express-validator");
const Branch = require("../models/branch.model");
const { Inventory, InventoryMovement } = require("../models/inventory.models");
const { authAdmin } = require("../middlewares/auth.middleware");
const { handle, validate, limit } = require("../middlewares/request.middleware");
const { scope, branchFilter } = require("../services/intelligence/access");
const inventory = require("../services/inventory");
const HttpError = require("../services/errors");

const router = Router();
router.use(authAdmin, limit(90, 60000, (req) => req.admin.id));
const page = query("page").optional().isString().bail().isInt({ min: 1, max: 1000 }).toInt();
const branch = param("branch").isMongoId();
const types = ["opening", "receipt", "correction", "reconcile", "return", "enable", "disable", "settings"];

router.get("/", [page, query("search").optional().isString().bail().trim().isLength({ max: 60 })], validate, handle(async (req, res) => {
  const granted = scope(req.admin).branches;
  const term = req.query.search?.replace(/[.*+?^$`{}()|[\]\\]/gu, "\\$&");
  const filter = { ...(granted === null ? {} : { _id: { $in: granted } }), ...(term ? { branchName: new RegExp(term, "iu") } : {}) };
  const current = req.query.page ?? 1;
  const rows = await Branch.find(filter).select("branchName").sort({ branchName: 1, _id: 1 }).skip((current - 1) * 20).limit(21).maxTimeMS(3000).lean();
  const states = await Inventory.find({ _id: { $in: rows.map(({ _id }) => _id) } }).select("-pending -bookings -version").lean();
  const byId = new Map(states.map((row) => [String(row._id), row]));
  res.json({ branches: rows.slice(0, 20).map(({ _id, branchName }) => ({ id: _id, name: branchName, ...inventory.serialize(byId.get(String(_id)), _id) })),
    page: current, hasMore: rows.length > 20 });
}));

router.get("/:branch", branch, validate, handle(async (req, res) => {
  const { branch } = await branchFilter(scope(req.admin), req.params.branch);
  const [row, stock] = await Promise.all([
    Branch.findById(branch).select("branchName").maxTimeMS(2500).lean(),
    Inventory.findById(branch).select("-pending -bookings -version").maxTimeMS(2500).lean(),
  ]);
  if (!row) throw new HttpError(404, "Branch is unavailable for this workspace");
  res.json({ id: row._id, name: row.branchName, ...inventory.serialize(stock, row._id) });
}));

router.get("/:branch/movements", [branch, query("before").optional().isString().bail().matches(/^\d{1,15}\.[\da-f]{64}$/u)], validate, handle(async (req, res) => {
  const { branch } = await branchFilter(scope(req.admin), req.params.branch);
  const cursor = req.query.before?.split(".");
  const filter = cursor ? { $or: [{ at: { $lt: new Date(Number(cursor[0])) } }, { at: new Date(Number(cursor[0])), _id: { $lt: cursor[1] } }] } : {};
  const active = await Inventory.findById(branch).select("pending").maxTimeMS(2500).lean();
  const stored = await InventoryMovement.find({ branch, ...filter }).sort({ at: -1, _id: -1 }).limit(21).maxTimeMS(3000).lean();
  const merged = new Map(stored.map((row) => [row._id, row]));
  for (const row of active?.pending ?? []) {
    if (!cursor || row.at.getTime() < Number(cursor[0]) || (row.at.getTime() === Number(cursor[0]) && row._id < cursor[1])) merged.set(row._id, row);
  }
  const rows = [...merged.values()].sort((a, b) => b.at - a.at || b._id.localeCompare(a._id));
  const last = rows[19];
  res.json({ movements: rows.slice(0, 20).map(({ signature, requestKey, lowAlert, ...row }) => row), next: rows.length > 20 ? `${last.at.getTime()}.${last._id}` : null });
}));

router.post("/:branch/movements", [branch, body("requestKey").isUUID(4), body("type").isIn(types),
  body("quantity").optional().custom((value) => Number.isInteger(value) && Math.abs(value) <= 1000000),
  body("threshold").optional().custom((value) => Number.isInteger(value) && value >= 0 && value <= 1000000),
  body("capacity").optional({ values: "null" }).custom((value) => Number.isInteger(value) && value > 0 && value <= 1000000),
  body("reason").isString().bail().trim().isLength({ min: 4, max: 240 }).custom((value) => !/[\p{Cc}\p{Cf}]/u.test(value)),
  body("order").optional().isMongoId(),
], validate, handle(async (req, res) => {
  const { branch } = await branchFilter(scope(req.admin), req.params.branch);
  const { type, requestKey, quantity, threshold, capacity, reason, order } = req.body;
  const needsAmount = ["opening", "receipt", "correction", "reconcile", "return"].includes(type);
  if ((needsAmount ? quantity === undefined : quantity !== undefined)
    || (["opening", "reconcile"].includes(type) && quantity < 0)
    || (type === "receipt" && quantity <= 0) || (type === "correction" && !quantity)
    || (type === "return" ? quantity !== 1 || !order : order !== undefined)
    || (type === "settings" && threshold === undefined && capacity === undefined)) throw new HttpError(400, "Check movement quantity, settings, and order reference");
  const result = await inventory.control(branch, { type, requestKey, quantity, threshold, capacity, reason, order }, req.admin._id);
  res.status(result.replay ? 200 : 201).json({ stock: inventory.serialize(result.stock, branch), movementId: result.movement?._id });
}));

module.exports = router;
