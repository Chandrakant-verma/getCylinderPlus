const { validationResult } = require("express-validator");
const orderModel = require("../models/order.model");
const userModel = require("../models/user.model");
const branchModel = require("../models/branch.model");
const mapController = require("./map.controller");
const mapService = require("../services/maps.service");
const cylinderModel = require("../models/cylinder.model");
const crypto = require("crypto");
const { sendMessageToSocketId } = require("../socket");

const razorpay = require("../controllers/payment.controller");

const captainModel = require("../models/captain.model");

const registerUser = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { firstName, lastName, password, address, contactNumber } = req.body;
    const email = req.body.email.toLowerCase().trim();

    const existingUser = await userModel.findOne({ email });
    if (existingUser) {
      return res.status(409).json({ message: "An account with this email already exists" });
    }

    const branches = await branchModel
      .find()
      .select("branchAddress")
      .sort({ createdAt: 1 });
    if (branches.length === 0) {
      return res.status(503).json({
        message: "Registration is unavailable because no delivery branches are configured.",
      });
    }

    let nearestBranch = branches[0];

    // A distance-matrix request is unnecessary when there's only one branch.
    // For multiple branches, compare available routes and use the closest one.
    if (branches.length > 1) {
      let minDistance = Infinity;
      let distanceLookupFailed = false;

      for (const branch of branches) {
        try {
          const distanceData = await mapService.getDistanceTime(
            address,
            branch.branchAddress,
          );
          const distance = Number(distanceData?.distance?.value);

          if (Number.isFinite(distance) && distance < minDistance) {
            minDistance = distance;
            nearestBranch = branch;
          }
        } catch (error) {
          distanceLookupFailed = true;
          console.error(`Branch distance lookup failed for ${branch._id}:`, error.message);
        }
      }

      if (minDistance === Infinity && distanceLookupFailed) {
        // Keep registration available during a temporary Distance Matrix outage.
        // The oldest configured branch acts as the default until the map service recovers.
        nearestBranch = branches[0];
        console.warn("Using the default delivery branch because distance lookup failed");
      }
    }

    if (!nearestBranch) {
      return res.status(503).json({
        message: "We couldn't find a delivery branch for this address. Check the address and try again.",
      });
    }

    const hashedPassword = await userModel.hashPassword(password);
    const user = await userModel.create({
      name: { firstName, lastName },
      email,
      password: hashedPassword,
      address,
      contactNumber,
      branch: nearestBranch._id,
    });

    const token = user.generateAuthToken();
    const publicUser = user.toObject();
    delete publicUser.password;

    res.cookie("token", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });

    return res.status(201).json({
      message: "Registration successful!",
      token,
      user: publicUser,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: "An account with this email already exists" });
    }

    console.error("User registration failed:", error);
    return res.status(503).json({
      message: "Registration couldn't be completed right now. Please try again.",
    });
  }
};

const loginUser = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { password } = req.body;
    const email = req.body.email.toLowerCase().trim();
    const user = await userModel.findOne({ email }).select("+password");

    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const token = user.generateAuthToken();
    const publicUser = user.toObject();
    delete publicUser.password;

    res.cookie("token", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });

    return res.status(200).json({ token, user: publicUser });
  } catch (error) {
    console.error("User login failed:", error.message);
    return res.status(500).json({ message: "Login couldn't be completed right now. Please try again." });
  }
};

const getUserProfile = async (req, res, next) => {
  res.status(200).json(req.user);
};

const updateUserProfile = async (req, res, next) => {
  // Logic to update user profile information
};

const logoutUser = async (req, res, next) => {
  res.clearCookie("token");
  const token = req.cookies.token || req.headers.authorization.split(" ")[1];

  // await blackListTokenModel.create({ token });

  res.status(200).json({ message: "Logged out" });
};

const deleteUser = async (req, res, next) => {
  // Logic to delete a user account
};

const makeOrder = async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { totalAmount, shippingAddress, branch } = req.body;

  if (totalAmount == null || shippingAddress == null || branch == null) {
    return res
      .status(400)
      .json({ message: "totalAmount , shippingAddress, branch are required" });
  }

  const otp = Math.floor(100000 + Math.random() * 900000).toString();

  const order = await orderModel.create({
    user: req.user?._id,
    totalAmount,
    shippingAddress,
    paymentStatus: "pending",
    deliveryStatus: "pending",
    deliveryOTP: otp,
    branch,
  });

  res.status(201).json({ message: "Order placed successfully", order });
};

const getUserOrders = async (req, res, next) => {
  const orders = await orderModel.find({ user: req.user._id });
  res.status(200).json({ orders });
};

const cancelOrder = async (req, res, next) => {
  const orderId = req.params.orderId;

  const order = await orderModel.findOne({ _id: orderId, user: req.user._id });

  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }

  order.deliveryStatus = "cancelled";
  await order.save();

  res.status(200).json({ message: "Order cancelled successfully", order });
};

const getOtp = async (req, res, next) => {
  const order = await orderModel.findOne({
    user: req.user._id,
    deliveryStatus: "pending",
  });

  if(!order){
    res.status(404).json({message: "order not found at user controller in get otp mtlb is user se related koi order nahi hai and req.user ko print kr rh hu : "})
  }

  res.status(200).json(order.deliveryOTP);
};

const getPrice = async (req, res, next) => {
  const cylinder = await cylinderModel.findOne();

  if (!cylinder) {
    return res.status(404).json({
      message: "Cylinder not found",
    });
  }

  res.status(200).json({
    price: cylinder.price,
  });
};

const getCurrentOrder = async (req, res) => {
  const order = await orderModel.findOne({
    user: req.user._id,
    deliveryStatus: {
      $in: ["pending", "reached"],
    },
  });

  res.status(200).json({
    success: true,
    order,
  });
};

const createPaymentOrder = async (req, res) => {
  try {
    const order = await orderModel.findOne({
      user: req.user._id,
      deliveryStatus: "reached",
      paymentStatus: "pending",
    });

    if (!order) {
      return res.status(404).json({
        message: "No pending payment found",
      });
    }

    const razorpayOrder = await razorpay.orders.create({
      amount: order.totalAmount * 100,
      currency: "INR",
    });

    order.razorpayOrderId = razorpayOrder.id;

    await order.save();

    res.status(200).json({
      orderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      key: process.env.RAZORPAY_KEY_ID,
    });
  } catch (err) {
    console.log(err);

    res.status(500).json({
      message: "Payment order creation failed",
    });
  }
};

const verifyPayment = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
      req.body;

    const generatedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(razorpay_order_id + "|" + razorpay_payment_id)
      .digest("hex");

    if (generatedSignature !== razorpay_signature) {
      return res.status(400).json({
        message: "Invalid payment",
      });
    }

    const order = await orderModel.findOne({
      razorpayOrderId: razorpay_order_id,
    });

    if (!order) {
      return res.status(404).json({
        message: "Order not found",
      });
    }

    order.paymentStatus = "paid";

    order.deliveryStatus = "delivered";

    order.razorpayPaymentId = razorpay_payment_id;

    order.paidAt = new Date();

    await order.save();

    const captains = await captainModel.find({
      branch: order.branch,
    });

    captains.forEach((captain) => {
      if (captain.socketId) {
        sendMessageToSocketId(captain.socketId, {
          event: "payment_completed",
          data: {
            orderId: order._id,
          },
        });
      }
    });

    const user = await userModel.findById(order.user);

    if (user?.socketId) {
      sendMessageToSocketId(user.socketId, {
        event: "payment_completed",
        data: {
          orderId: order._id,
          userId: order.user,
        },
      });
    }

    res.status(200).json({
      success: true,
    });
  } catch (err) {
    console.log(err);

    res.status(500).json({
      message: "Verification failed",
    });
  }
};

module.exports = {
  registerUser,
  loginUser,
  getUserProfile,
  updateUserProfile,
  logoutUser,
  deleteUser,
  makeOrder,
  getUserOrders,
  cancelOrder,
  getOtp,
  getPrice,
  getCurrentOrder,
  createPaymentOrder,
  verifyPayment,
};
