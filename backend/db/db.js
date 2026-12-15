const mongoose = require("mongoose");

async function connectToDb() {
  const uri = process.env.DB_CONNECT || process.env.MONGO_URI;
  if (!uri) throw new Error("MongoDB connection is not configured");
  const db = await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000, monitorCommands: process.env.DB_TELEMETRY !== "0" });
  require("../services/telemetry").observeDatabase(db.connection.getClient());
  return db;
}

module.exports = connectToDb;
