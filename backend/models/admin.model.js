const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const adminSchema = new mongoose.Schema(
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
    password: {
      type: String,
      required: true,
      select: false,
    },
    sessionVersion: { type: Number, default: 0 },
    intelligenceBranches: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
    address: {
      type: String,
      required: true,
      trim: true,
    },
    contactNumber: {
      type: String,
      required: true,
      trim: true,
    },
  },
  {
    timestamps: true,
  },
);

adminSchema.set("toJSON", {
  transform(doc, result) {
    delete result.password;
    delete result.socketId;
    delete result.sessionVersion;
    delete result.intelligenceBranches;
    return result;
  },
});

adminSchema.methods.comparePassword = async function (password) {
    return await bcrypt.compare(password, this.password);
}

adminSchema.statics.hashPassword = async function (password) {
    return await bcrypt.hash(password, 10);
}

module.exports = mongoose.model("Admin", adminSchema);
