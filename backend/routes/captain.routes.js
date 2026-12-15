const { Router } = require("express");
const { body, param } = require("express-validator");
const records = require("../services/record-query.service");
const { stage } = require("../services/delivery.service");
const orderDetails = require("../controllers/delivery-history.controller");
const captains = require("../controllers/captain.controller");
const { authCaptain, login, logout } = require("../middlewares/auth.middleware");
const { handle, validate, registerValidation, loginValidation, limit } = require("../middlewares/request.middleware");

const router = Router();
const orderId = param("orderId").isMongoId();
const loginLimit = limit(20, 15 * 60 * 1000);
const signupLimit = limit(15, 15 * 60 * 1000);

router.post("/register", signupLimit, registerValidation(6), [
  body("branch").isString().bail().isMongoId(),
  body("signupCode").optional().isString().bail().isLength({ max: 256 }),
], validate, handle(captains.createCaptain));

router.post("/login", loginLimit, loginValidation, validate, handle((req, res) => login(req, res, "captain")));
router.get("/get-branches", handle(captains.getBranches));
router.use(authCaptain);
router.get("/profile", handle(captains.getCaptainProfile));
router.post("/logout", handle(logout));
router.patch("/availability", body("acceptingDeliveries").custom((value) => typeof value === "boolean"), validate, handle(captains.setAvailability));
router.get("/history", handle(captains.getHistory));
router.get("/history/page", handle(async (req, res) => res.json(await records.listOrders(req.query, { captain: req.captain._id }))));
router.get("/assigned-orders", handle(captains.getAssignedOrders));
router.get("/assigned-orders/page", handle(async (req, res) => res.json(await records.listCaptainQueue(req.query, req.captain))));
router.get("/orders/:orderId", orderId, validate, handle(captains.getOrder));
router.post("/orders/:orderId/claim", orderId, body("deferStart").optional().custom((value) => typeof value === "boolean"), validate, handle(captains.claimOrder));
router.post("/orders/:orderId/start", orderId, validate, handle(captains.captainMilestone(stage.started)));
router.post("/orders/:orderId/arriving", orderId, validate, handle(captains.captainMilestone(stage.soon)));
router.get("/orders/:orderId/history", orderId, validate, handle(orderDetails.getHistory));
router.get("/orders/:orderId/tracking", orderId, validate, handle(orderDetails.getTracking));
router.post("/verifyOtp", [
  body("orderId").isString().bail().isMongoId(),
  body("otp").isString().bail().matches(/^\d{6}$/),
], validate, handle(captains.verifyOtp));

module.exports = router;
