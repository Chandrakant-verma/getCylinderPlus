const { Router } = require("express");
const { body, param, query } = require("express-validator");
const { authAdmin, authUser } = require("../middlewares/auth.middleware");
const { handle, validate, limit } = require("../middlewares/request.middleware");
const support = require("../services/support");

function supportRoutes(role) {
  const router = Router();
  router.use(role === "admin" ? authAdmin : authUser, limit(90, 60000, (req) => req.session.account.id));
  const owner = (req) => req.session.account;
  const id = param("id").isMongoId();

  router.get("/", [query("page").optional().isString().bail().isInt({ min: 1, max: 1000 }).toInt(),
    query("status").optional().isIn(support.statuses), query("search").optional().isString().bail().trim().isLength({ max: 80 }),
  ], validate, handle(async (req, res) => res.json(await support.list(role, owner(req), req.query))));
  if (role === "user") router.post("/", [
    body("requestId").isUUID(4), body("category").isIn(support.categories), body("orderId").optional().isMongoId(),
    body("subject").isString().bail().trim().isLength({ min: 4, max: 100 }),
    body("description").isString().bail().trim().isLength({ min: 8, max: 2000 }),
  ], validate, handle(async (req, res) => {
    const result = await support.create(owner(req), req.body);
    res.status(result.replay ? 200 : 201).json(result.ticket);
  }));
  router.get("/:id", id, validate, handle(async (req, res) => res.json(await support.get(role, owner(req), req.params.id))));
  router.post("/:id/replies", [id, body("requestId").isUUID(4),
    body("message").optional().isString().bail().trim().isLength({ max: 1600 }),
    body("status").optional().isIn(role === "admin" ? support.statuses : ["closed"]),
    body("priority").optional().isIn(role === "admin" ? support.priorities : []),
  ], validate, handle(async (req, res) => res.json(await support.reply(role, owner(req), req.params.id, req.body))));
  return router;
}

module.exports = { supportRoutes };
