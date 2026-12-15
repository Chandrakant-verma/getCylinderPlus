const { validationResult, body } = require("express-validator");

function handle(handler) {
  return (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next);
}

function validate(req, res, next) {
  const errors = validationResult(req).formatWith(({ msg, path }) => ({ msg, path }));
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  return next();
}

const email = () => body("email").isString().bail().trim().isEmail().bail().customSanitizer((value) => value.toLowerCase());
const text = (field, max = 200) => body(field).isString().bail().trim().isLength({ min: 1, max });
const loginValidation = [email(), body("password").isString().bail().isLength({ min: 1, max: 256 })];
const registerValidation = (minimum) => [
  text("firstName", 80), text("lastName", 80), email(), text("address", 400), text("contactNumber", 40),
  body("password").isString().bail().isLength({ min: minimum }).custom((value) => Buffer.byteLength(value) <= 72),
];

function limit(max, ms, identify = (req) => req.ip) {
  const counters = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, counter] of counters) {
      if (counter.resetAt <= now) counters.delete(key);
    }
  }, ms);
  cleanup.unref();

  return (req, res, next) => {
    const key = identify(req);
    const now = Date.now();
    let counter = counters.get(key);
    if (!counter || counter.resetAt <= now) {
      counter = { count: 0, resetAt: now + ms };
      counters.set(key, counter);
    }
    counter.count += 1;
    if (counter.count > max) {
      res.set("Retry-After", String(Math.ceil((counter.resetAt - now) / 1000)));
      return res.status(429).json({ message: "Too many requests. Try again later." });
    }
    return next();
  };
}

function bearerOnly(req, res, next) {
  if (!req.get("authorization")) return res.status(401).json({ message: "Bearer authorization is required" });
  return next();
}

module.exports = {
  handle, validate, text, loginValidation, registerValidation, limit, bearerOnly,
};
