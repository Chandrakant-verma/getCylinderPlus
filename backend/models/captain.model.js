const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const captainSchema = new mongoose.Schema(
  {
    name: {
      firstName: {
        type: String,
        required: true, 
    },
        lastName: {
        type: String,
        required: true, 
    },
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    address: {
      type: String,
      required: true
    },
    contactNumber: {
      type: String,
      required: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    branch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Branch",
      required: true,
    },
    acceptingDeliveries: { type: Boolean, default: true },
    sessionVersion: { type: Number, default: 0 },
    socketId:{
      type: String,
    }
  },
  {
    timestamps: true,
  },
);

captainSchema.set("toJSON", {
  transform(doc, result) {
    delete result.password;
    delete result.socketId;
    delete result.sessionVersion;
    return result;
  },
});

captainSchema.methods.comparePassword = async function (password) {
    return await bcrypt.compare(password, this.password);
}


captainSchema.statics.hashPassword = async function (password) {
    return await bcrypt.hash(password, 10);
}

captainSchema.index({ createdAt: -1, _id: -1 });
captainSchema.index({ branch: 1, createdAt: -1, _id: -1 });
captainSchema.index({ "name.firstName": 1, "name.lastName": 1, _id: 1 });

module.exports = mongoose.model('Captain', captainSchema);