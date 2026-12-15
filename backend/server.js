require("dotenv").config();
const http = require("node:http");
const mongoose = require("mongoose");
const app = require("./app");
const connectToDb = require("./db/db");
const { initializeSocket } = require("./socket");
const Order = require("./models/order.model");
const { ensureAssistantIndexes } = require("./models/assistant.models");
const IntelligenceArtifact = require("./models/intelligence.model");
const { Inventory, InventoryMovement } = require("./models/inventory.models");
const Ticket = require("./models/support.model");
const { startNotificationWorker } = require("./services/notifications.service");

async function start() {
  const jwtSecret = process.env.JWT_SECRET;
  // if (!jwtSecret || (process.env.NODE_ENV === "production" && jwtSecret.length < 32)) {
  //   console.error("Startup failed. Set JWT_SECRET to a signing secret of at least 32 characters for production.");
  //   process.exitCode = 1;
  //   return;
  // }
  await connectToDb();
  await Promise.all([ensureAssistantIndexes(), IntelligenceArtifact.createIndexes(), Inventory.createIndexes(), InventoryMovement.createIndexes(), Ticket.createIndexes(), Order.createIndexes(), ...['Notification', 'Cylinder', 'User', 'Captain', 'Branch'].map((name) => mongoose.model(name).createIndexes())]);
  const port = Number(process.env.PORT || 3000);
  const server = http.createServer(app);
  const io = initializeSocket(server);
  const stopWorker = startNotificationWorker(io);
  server.once("close", stopWorker);
  app.set("io", io);
  server.on("error", (error) => {
    stopWorker();
    console.error("HTTP server failed", error.code);
    void mongoose.disconnect();
    process.exitCode = 1;
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      io.close(() => void mongoose.disconnect());
    });
  }
  server.listen(port, () => console.log(`getCylinder+ API listening on port ${port}`));
}

start().catch(async (error) => {
  // Connection errors can include infrastructure details.
  if (error.code === "MONGO_URI_REQUIRED") {
    console.error("Startup failed.", error.message);
  } else {
    console.error("Startup failed. Check database connectivity and required configuration.", error.name);
  }
  await mongoose.disconnect();
  process.exitCode = 1;
});
