require("dotenv").config();
const mongoose = require("mongoose");
const Captain = require("../models/captain.model");
const connectToDb = require("../db/db");

async function resetPassword() {
  const email = process.env.CAPTAIN_EMAIL?.trim().toLowerCase();
  const password = process.env.CAPTAIN_PASSWORD;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || !password || password.length < 12 || Buffer.byteLength(password) > 72) {
    console.error("Set CAPTAIN_EMAIL and a CAPTAIN_PASSWORD of at least 12 characters and at most 72 bytes.");
    process.exitCode = 1;
    return;
  }
  await connectToDb();
  const captain = await Captain.findOne({ email }).select("_id");
  if (!captain) {
    console.error("Captain account not found in the configured database.");
    process.exitCode = 1;
    return;
  }
  const result = await Captain.updateOne({ _id: captain._id }, {
    $set: { password: await Captain.hashPassword(password) },
    $inc: { sessionVersion: 1 },
  });
  if (!result.matchedCount) {
    console.error("Captain account no longer exists.");
    process.exitCode = 1;
    return;
  }
  console.log("Captain password updated.");
}

resetPassword().catch((error) => {
  console.error("Could not reset the captain password.", error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
