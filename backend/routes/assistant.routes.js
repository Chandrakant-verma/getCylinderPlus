const { Router } = require("express");
const { body, param, query } = require("express-validator");
const { authUser } = require("../middlewares/auth.middleware");
const { handle, validate } = require("../middlewares/request.middleware");
const conversations = require("../services/assistant/conversations");

function createConversationRoutes({ guard, store = conversations, owner = (req) => req.session.account._id, options = () => ({}) } = {}) {
  const router = Router();
  if (guard) router.use(guard);
  const id = param("id").isMongoId();
  const message = param("turn").isUUID(4);
  const title = () => body("title").isString().bail().trim().isLength({ min: 1, max: 100 });

  router.get("/conversations", query("page").optional().isString().bail().isInt({ min: 1, max: 100 }).toInt(), validate, handle(async (req, res) => {
    res.json(await store.list(owner(req), req.query.page ?? 1));
  }));
  router.post("/conversations", title().optional(), validate, handle(async (req, res) => {
    res.status(201).json(await store.create(req.session.account, req.body.title));
  }));
  router.get("/conversations/:id", id, validate, handle(async (req, res) => {
    res.json(await store.get(owner(req), req.params.id));
  }));
  router.patch("/conversations/:id", [id, title()], validate, handle(async (req, res) => {
    res.json(await store.rename(req.session.account, req.params.id, req.body.title));
  }));
  router.delete("/conversations/:id", id, validate, handle(async (req, res) => {
    await store.remove(owner(req), req.params.id);
    res.sendStatus(204);
  }));
  router.post("/conversations/:id/messages", [
    id, body("requestId").isUUID(4), body("input").isString().bail().trim().isLength({ min: 1, max: 1800 }),
  ], validate, handle(async (req, res) => {
    const { code, turn } = await store.send(req.session.account, req.params.id, req.body.requestId, req.body.input, false, options(req));
    res.status(code).json(turn);
  }));
  router.post("/conversations/:id/messages/:turn/retry", [id, message], validate, handle(async (req, res) => {
    const { code, turn } = await store.send(req.session.account, req.params.id, req.params.turn, null, true);
    res.status(code).json(turn);
  }));
  router.post("/conversations/:id/messages/:turn/stop", [id, message], validate, handle(async (req, res) => {
    res.json(await store.stop(owner(req), req.params.id, req.params.turn));
  }));
  router.patch("/conversations/:id/messages/:turn/feedback", [id, message, body("value").isIn(["up", "down"])], validate, handle(async (req, res) => {
    res.json(await store.feedback(owner(req), req.params.id, req.params.turn, req.body.value));
  }));

  return router;
}

module.exports = createConversationRoutes({ guard: authUser });
module.exports.createConversationRoutes = createConversationRoutes;
