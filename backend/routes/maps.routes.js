const { Router } = require("express");
const { body, query } = require("express-validator");
const maps = require("../controllers/map.controller");
const { getTrackingMap } = require("../controllers/tracking-map.controller");
const { auth } = require("../middlewares/auth.middleware");
const { handle, validate, limit } = require("../middlewares/request.middleware");

const router = Router();
const address = (name) => query(name).isString().bail().trim().isLength({ min: 3, max: 400 });
const reverseLimit = limit(30, 60 * 1000);
const mapsLimit = limit(90, 60 * 1000, (req) => req.session.account.id);

router.get("/get-address-from-coordinate", reverseLimit, [
  query("lat").isString().bail().isFloat({ min: -90, max: 90 }),
  query("lng").isString().bail().isFloat({ min: -180, max: 180 }),
], validate, handle(maps.getAddressFromCoordinate));

router.post("/tracking-image", auth("user", "captain"), limit(15, 60000, (req) => req.session.account.id),
  body("orderId").isString().bail().isMongoId(), validate, handle(getTrackingMap));

router.use(auth("user", "captain", "admin"), mapsLimit);
router.get("/get-coordinates", address("address"), validate, handle(maps.getCoordinates));
router.get("/get-distance-time", address("origin"), address("destination"), validate, handle(maps.getDistanceTime));
router.get("/get-suggestions", address("input"), validate, handle(maps.getAutoCompleteSuggestions));

module.exports = router;
