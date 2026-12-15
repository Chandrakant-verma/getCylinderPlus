const { Router } = require("express");
const { param, query } = require("express-validator");
const { auth } = require("../middlewares/auth.middleware");
const { handle, validate } = require("../middlewares/request.middleware");
const Notification = require("../models/notification.model");
const { publicNotification } = require("../services/notifications.service");
const HttpError = require("../services/errors");

const router = Router();
router.use(auth("user", "captain", "admin"));

function scope(req) {
  return { recipientId: req.session.account._id, recipientRole: req.session.role };
}

function parseCursor(value) {
  if (!value) return null;
  const match = /^(\d{1,15})\.([a-f0-9]{64})$/.exec(value);
  if (!match) throw new HttpError(400, "Invalid notification cursor");
  return { date: new Date(Number(match[1])), id: match[2] };
}

router.get("/", [
  query("limit").optional().isString().bail().isInt({ min: 1, max: 30 }).toInt(),
  query("before").optional({ values: "falsy" }).isString().bail().isLength({ max: 80 }),
], validate, handle(async (req, res) => {
  const cursor = parseCursor(req.query.before);
  const limit = req.query.limit ?? 12;
  const filter = scope(req);
  if (cursor) filter.$or = [
    { createdAt: { $lt: cursor.date } }, { createdAt: cursor.date, _id: { $lt: cursor.id } },
  ];
  const items = await Notification.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
  const last = items[limit - 1];
  return res.json({
    notifications: items.slice(0, limit).map(publicNotification),
    nextCursor: items.length > limit ? `${last.createdAt.getTime()}.${last._id}` : null,
  });
}));

router.get("/unread-count", handle(async (req, res) => res.json({
  count: await Notification.countDocuments({ ...scope(req), readAt: null }),
})));

function notifyRead(req) {
  req.app.get("io")?.to(`${req.session.role}:${req.session.account.id}`).emit("notification:changed");
}

router.patch("/read-all", handle(async (req, res) => {
  const result = await Notification.updateMany({ ...scope(req), readAt: null }, { $set: { readAt: new Date() } });
  if (result.modifiedCount) notifyRead(req);
  return res.json({ updated: result.modifiedCount });
}));

router.patch("/:id/read", param("id").matches(/^[a-f0-9]{64}$/), validate, handle(async (req, res) => {
  const filter = { ...scope(req), _id: req.params.id };
  const updated = await Notification.findOneAndUpdate({ ...filter, readAt: null }, { $set: { readAt: new Date() } }, { returnDocument: "after" });
  const notification = updated || await Notification.findOne(filter);
  if (!notification) throw new HttpError(404, "Notification not found");
  if (updated) notifyRead(req);
  return res.json({ notification: publicNotification(notification) });
}));

module.exports = router;
