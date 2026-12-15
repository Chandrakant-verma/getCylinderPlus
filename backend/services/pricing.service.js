const Cylinder = require("../models/cylinder.model");
const { event } = require("./delivery.service");
const HttpError = require("./errors");

function toPaise(amount) {
  if (typeof amount !== "number" && typeof amount !== "string") return null;
  const value = String(amount).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const paise = Math.round(Number(value) * 100);
  return Number.isSafeInteger(paise) && paise >= 100 ? paise : null;
}

function getCylinder() {
  return Cylinder.findOne().sort({ _id: 1 });
}

async function setPrice(value, adminId) {
  const paise = toPaise(value);
  if (paise === null) throw new HttpError(400, "Enter a valid INR price of at least ₹1 with up to two decimal places");
  const price = String(paise / 100);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await getCylinder();
    if (current?.price === price) return current;
    const filter = { _id: current?._id || "000000000000000000000001", price: current?.price ?? null };
    try {
      const updated = await Cylinder.findOneAndUpdate(filter, {
        $set: { price },
        $push: { events: event("PRICE_UPDATED", { role: "admin", id: adminId }, { previousPrice: current?.price, price }) },
      }, { upsert: !current, returnDocument: "after", runValidators: true });
      if (updated) return updated;
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
  }
  throw new HttpError(409, "The price changed. Refresh and try again.");
}

module.exports = { getCylinder, setPrice, toPaise };
