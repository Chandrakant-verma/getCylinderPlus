const { Server } = require("socket.io");
const mongoose = require("mongoose");
const { clientOrigins } = require("./config");
const { authenticate } = require("./middlewares/auth.middleware");
const { receiveLocation, validPoint } = require("./services/live-tracking.service");
const { currentStage } = require("./services/delivery.service");

function accountRoom(role, id) {
  return `${role}:${id}`;
}

function branchRoom(id) {
  return `branch:${id}`;
}

function notifyBranch(io, branch) {
  io?.to(branchRoom(branch)).emit("order_made", { time: Date.now() });
}

function notifyCustomer(io, order, event) {
  io?.to(accountRoom("user", order.user)).emit(event, { orderId: order._id, userId: order.user });
}

function notifyDelivery(io, order) {
  const data = { orderId: order._id, milestone: currentStage(order) };
  if (!io) return;
  const rooms = [accountRoom("user", order.user)];
  if (order.captain) rooms.push(accountRoom("captain", order.captain));
  io.to(rooms).emit("delivery:updated", data);
}

function notifyPayment(io, order) {
  notifyDelivery(io, order);
  notifyCustomer(io, order, "payment_completed");
  if (order.captain) {
    io?.to(accountRoom("captain", order.captain)).emit("payment_completed", { orderId: order._id });
  } else {
    io?.to(branchRoom(order.branch)).emit("payment_completed", { orderId: order._id });
  }
  notifyBranch(io, order.branch);
}

function initializeSocket(server) {
  const origins = clientOrigins();
  const io = new Server(server, {
    cors: { origin: origins, credentials: true },
    allowRequest: ({ headers }, done) => done(null, !headers.origin || origins.includes(headers.origin)),
    maxHttpBufferSize: 8192,
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const session = typeof token === "string" && await authenticate(token, ["user", "captain", "admin"]);
      if (!session) return next(new Error("Unauthorized"));
      socket.data.session = session;
      return next();
    } catch {
      return next(new Error("Authentication unavailable"));
    }
  });

  io.on("connection", (socket) => {
    require("./services/telemetry").socketConnected(socket);
    const { account, role, sessionId, expiresAt } = socket.data.session;
    socket.join([accountRoom(role, account.id), `session:${sessionId}`]);
    if (role === "captain" && account.branch) socket.join(branchRoom(account.branch));

    const expire = setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt.getTime() - Date.now()));
    socket.on("disconnect", () => clearTimeout(expire));

    let lastLocation = 0;
    socket.on("location_update_from_captain_for_server", async (data, callback) => {
      const acknowledge = typeof callback === "function" ? callback : () => {};
      const { orderId, locationData } = data ?? {};
      if (role !== "captain" || !mongoose.isObjectIdOrHexString(orderId) || !validPoint(locationData)) {
        return acknowledge({ accepted: false });
      }
      if (Date.now() - lastLocation < 1000) return acknowledge({ accepted: false });
      lastLocation = Date.now();

      try {
        return acknowledge({ accepted: await receiveLocation(io, account, orderId, locationData) });
      } catch {
        return acknowledge({ accepted: false });
      }
    });
  });

  return io;
}

module.exports = { initializeSocket, notifyBranch, notifyCustomer, notifyPayment, notifyDelivery, accountRoom };
