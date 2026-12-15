require("dotenv").config();
const mongoose = require("mongoose");
const Admin = require("../models/admin.model");
const connectToDb = require("../db/db");

async function provision() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || !password || password.length < 12 || Buffer.byteLength(password) > 72) {
    console.error("Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters and at most 72 bytes.");
    process.exitCode = 1;
    return;
  }

  const resetPassword = process.argv.includes("--reset-password");
  await connectToDb();
  const admin = await Admin.findOne({ email });

  if (admin && resetPassword) {
    await Admin.updateOne({ _id: admin._id }, {
      $set: { password: await Admin.hashPassword(password) },
      $inc: { sessionVersion: 1 },
    });
    console.log("Admin password updated.");
    return;
  }
  if (admin || resetPassword) {
    console.error(admin ? "Admin already exists. Use --reset-password to change the password." : "Admin account not found.");
    process.exitCode = 1;
    return;
  }

  const firstName = process.env.ADMIN_FIRST_NAME?.trim();
  const lastName = process.env.ADMIN_LAST_NAME?.trim();
  const address = process.env.ADMIN_ADDRESS?.trim();
  const contactNumber = process.env.ADMIN_CONTACT_NUMBER?.trim();
  if (!firstName || !lastName || !address || !contactNumber) {
    console.error("Set ADMIN_FIRST_NAME, ADMIN_LAST_NAME, ADMIN_ADDRESS and ADMIN_CONTACT_NUMBER.");
    process.exitCode = 1;
    return;
  }

  await Admin.create({
    name: { firstName, lastName }, email, address, contactNumber, password: await Admin.hashPassword(password),
  });
  console.log("Admin account created.");
}

provision().catch((error) => {
  console.error("Could not provision the admin account.", error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
