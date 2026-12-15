const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema(
  {
    name: {
      firstName: { type: String, required: true},
      lastName: { type: String, required: true }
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
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
    },
    socketId:{
      type: String,
    }
  },
  {
    timestamps: true,
  },
);

userSchema.set("toJSON", {
  transform(doc, result) {
    delete result.password;
    delete result.socketId;
    return result;
  },
});

userSchema.methods.comparePassword = async function (password) {
    return await bcrypt.compare(password, this.password);
}

userSchema.statics.hashPassword = async function (password) {
    return await bcrypt.hash(password, 10);
}

userSchema.index({ createdAt: -1, _id: -1 });
userSchema.index({ branch: 1, createdAt: -1, _id: -1 });
userSchema.index({ "name.firstName": 1, "name.lastName": 1, _id: 1 });

module.exports = mongoose.model("User", userSchema);