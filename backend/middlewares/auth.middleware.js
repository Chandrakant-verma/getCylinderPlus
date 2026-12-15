const { createHash, randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const models = {
  user: require("../models/user.model"),
  captain: require("../models/captain.model"),
  admin: require("../models/admin.model"),
};

const RevokedSession = mongoose.model("RevokedSession", new mongoose.Schema({
  _id: String,
  expiresAt: { type: Date, required: true, expires: 0 },
}));

function issueToken(account, role) {
  const claims = { _id: account.id, role };
  if (role === "admin" || role === "captain") claims.version = account.sessionVersion ?? 0;
  return jwt.sign(claims, process.env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: "24h",
    jwtid: randomUUID(),
  });
}

async function authenticate(token, roles) {
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return null;
  }
  if (!mongoose.isObjectIdOrHexString(claims?._id) || !Number.isFinite(claims.exp)) return null;
  if (claims.role && !roles.includes(claims.role)) return null;

  const sessionId = createHash("sha256").update(token).digest("hex");
  if (await RevokedSession.exists({ _id: sessionId })) return null;

  // Tokens issued before role claims existed remain usable for unambiguous accounts.
  const candidates = claims.role ? [claims.role] : Object.keys(models);
  const accounts = await Promise.all(candidates.map((role) => models[role].findById(claims._id)));
  const matches = accounts.flatMap((account, index) => account ? [{ account, role: candidates[index] }] : []);
  if (matches.length !== 1 || !roles.includes(matches[0].role)) return null;
  // Previous admin tokens could be issued without validating a password.
  const [match] = matches;
  if (match.role === "admin" && !claims.role) return null;
  if (["admin", "captain"].includes(match.role) && (claims.version ?? 0) !== (match.account.sessionVersion ?? 0)) return null;
  return { ...matches[0], sessionId, expiresAt: new Date(claims.exp * 1000) };
}

function auth(...roles) {
  return async (req, res, next) => {
    try {
      const header = req.get("authorization");
      const token = header === undefined ? req.cookies.token : /^Bearer (\S+)$/i.exec(header)?.[1];
      const session = token && await authenticate(token, roles);
      if (!session) return res.status(401).json({ message: "Unauthorized" });
      req.session = session;
      req[session.role] = session.account;
      res.set("Cache-Control", "no-store");
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function cookieOptions() {
  return { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production" };
}

async function login(req, res, role) {
  const { email, password } = req.body;
  const account = await models[role].findOne({ email }).select("+password");
  if (!account || !await account.comparePassword(password)) {
    return res.status(401).json({ message: "Invalid email or password" });
  }
  const token = issueToken(account, role);
  res.set("Cache-Control", "no-store");
  res.cookie("token", token, { ...cookieOptions(), maxAge: 24 * 60 * 60 * 1000 });
  return res.json({ token, [role]: account });
}

async function revokeSession(req) {
  const { sessionId, expiresAt } = req.session;
  await RevokedSession.updateOne({ _id: sessionId }, { $set: { expiresAt } }, { upsert: true });
  req.app.get("io")?.in(`session:${sessionId}`).disconnectSockets(true);
}

async function logout(req, res) {
  await revokeSession(req);
  res.clearCookie("token", cookieOptions());
  return res.json({ message: "Logged out" });
}

module.exports = {
  auth,
  authenticate,
  issueToken,
  login,
  logout,
  revokeSession,
  authUser: auth("user"),
  authCaptain: auth("captain"),
  authAdmin: auth("admin"),
};
