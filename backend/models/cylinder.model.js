const { Schema, model } = require("mongoose");
const eventSchema = require("./operation-event.schema");

const cylinderSchema = new Schema({
  price: { type: String, required: true },
  events: { type: [eventSchema], default: undefined, select: false },
}, { timestamps: true });

cylinderSchema.index({ "events.pending": 1, _id: 1 }, { partialFilterExpression: { "events.pending": true } });

module.exports = model("Cylinder", cylinderSchema);
