const { Router } = require("express");
const { body, header, param, query } = require("express-validator");
const users = require("../controllers/user.controller");
const records = require("../services/record-query.service");
const history = require("../controllers/delivery-history.controller");
const { customerReasons } = require("../services/delivery.service");
const payment = require("../controllers/payment.controller");
const receipt = require("../services/receipt");
const { authUser, login, logout } = require("../middlewares/auth.middleware");
const { handle, validate, registerValidation, loginValidation, limit, bearerOnly, text } = require("../middlewares/request.middleware");

const router = Router();
const orderId = param("orderId").isMongoId();
const bookingKey = header("Idempotency-Key").optional().isString().bail().isUUID();
const loginLimit = limit(20, 15 * 60 * 1000);
const signupLimit = limit(15, 15 * 60 * 1000);

router.post("/register", signupLimit, registerValidation(6), validate, handle(users.registerUser));
router.post("/login", loginLimit, loginValidation, validate, handle((req, res) => login(req, res, "user")));
router.use(authUser);

router.get("/profile", handle(users.getUserProfile));
router.post("/logout", handle(logout));
router.delete("/delete", handle(users.deleteUser));
router.get("/price", handle(users.getPrice));
router.get("/orders", handle(users.getUserOrders));
router.get("/orders/page", handle(async (req, res) => res.json(await records.listOrders(req.query, { owner: req.user._id }))));
router.get("/orders/current", handle(users.getCurrentOrder));
router.post("/orders", bookingKey, text("shippingAddress", 400).optional(), validate, handle(users.makeOrder));
router.post("/orders/:orderId/cancel", orderId, body("reason").optional().isString().bail().isIn(customerReasons), validate, handle(users.cancelOrder));
router.get("/orders/:orderId/receipt", orderId, validate, handle(receipt.handler("pdf")));
router.get("/orders/:orderId/receipt/details", orderId, validate, handle(receipt.handler("json")));
router.get("/orders/:orderId/history", orderId, validate, handle(history.getHistory));
router.get("/orders/:orderId/tracking", orderId, validate, handle(history.getTracking));
router.post("/orders/:orderId/reorder", orderId, bookingKey, validate, handle(users.reorder));
router.post("/orders/:orderId/rating", orderId, [
  body("score").custom((value) => Number.isInteger(value) && value >= 1 && value <= 5),
  body("feedback").optional().isString().bail().trim().isLength({ max: 400 }).custom((value) => !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(value)),
], validate, handle(users.rateOrder));
router.get("/orders/cancel/:orderId", bearerOnly, orderId, validate, handle(users.cancelOrder));
router.get("/get-otp", query("orderId").optional().isString().bail().isMongoId(), validate, handle(users.getOtp));
router.post("/create-order", body("orderId").optional().isString().bail().isMongoId(), validate, handle(payment.createPaymentOrder));
router.post("/verify", [
  body("razorpay_order_id").isString().bail().matches(/^order_[a-zA-Z0-9]+$/).isLength({ max: 64 }),
  body("razorpay_payment_id").isString().bail().matches(/^pay_[a-zA-Z0-9]+$/).isLength({ max: 64 }),
  body("razorpay_signature").isString().bail().isHexadecimal().isLength({ min: 64, max: 64 }),
], validate, handle(payment.verifyPayment));

module.exports = router;
