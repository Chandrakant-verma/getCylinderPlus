const User = require("../models/user.model");
const Captain = require("../models/captain.model");
const Order = require("../models/order.model");
const { visible } = require("../services/order-visibility");
const Branch = require("../models/branch.model");
const { getCylinder, setPrice } = require("../services/pricing.service");
const analytics = require("../services/analytics.service");

module.exports = {
  getAdminProfile: (req, res) => res.json(req.admin),
  getAllUsers: async (req, res) => res.json(await User.find().populate("branch")),
  getAllCaptains: async (req, res) => res.json(await Captain.find().populate("branch")),
  getAllOrders: async (req, res) => res.json(await Order.find({ deliveryStatus: visible }).sort({ createdAt: -1 }).populate("branch").populate("user", "name email")),
  getBranches: async (req, res) => res.json({ branches: await Branch.find().sort({ branchName: 1 }) }),
  getPrice: async (req, res) => res.json({ price: (await getCylinder())?.price ?? null }),
  getMetrics: async (req, res) => res.json(await analytics.getMetrics(req.admin)),
  addBranch: async (req, res) => {
    const { branchName, branchAddress, contactNumber } = req.body;
    const branch = await Branch.create({ branchName, branchAddress, contactNumber });
    return res.status(201).json({ message: "Branch created successfully", branch });
  },
  getBusinessInsights: async (req, res) => res.json({
    insights: await analytics.generateAnalytics("Summarize order growth, paid revenue, delivery performance, cancellation risk and next-month outlook.", req.admin),
  }),
  askAnalytics: async (req, res) => res.json({ answer: await analytics.generateAnalytics(req.body.question, req.admin) }),
  setPrice: async (req, res) => res.json(await setPrice(req.method === "GET" ? req.query.price : req.body?.price, req.admin._id)),
};
