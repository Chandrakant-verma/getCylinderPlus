const Order = require("../../models/order.model");
const { visible } = require("../order-visibility");
const User = require("../../models/user.model");
const Captain = require("../../models/captain.model");
const Branch = require("../../models/branch.model");
const { safeLabel } = require("./access");

const isDate = (field) => ({ $eq: [{ $type: field }, "date"] });
const equal = (field, value) => ({ $eq: [`$${field}`, value] });
const sum = (condition, value = 1) => ({ $sum: { $cond: [condition, value, 0] } });
const windows = (period) => ({ $gte: period.start, $lt: period.end });
const between = (field, period) => ({ $and: [isDate(field), { $gte: [field, period.start] }, { $lt: [field, period.end] }] });
const paid = equal("paymentStatus", "paid");
const delivered = equal("deliveryStatus", "delivered");
const cancelled = equal("deliveryStatus", "cancelled");
const pending = equal("deliveryStatus", "pending");
const owes = { $and: [equal("deliveryStatus", "reached"), equal("paymentStatus", "pending")] };
const unassigned = { $and: [pending, { $eq: [{ $ifNull: ["$captain", null] }, null] }] };
const safeDate = (preferred, legacy) => ({ $cond: [isDate(preferred), preferred, legacy] });
const day = (field, period) => ({ $dateToString: { format: "%Y-%m-%d", date: field, timezone: period.timeZone } });
const duration = (from, to) => ({ $cond: [
  { $and: [isDate(from), isDate(to), { $gte: [to, from] }] }, { $divide: [{ $subtract: [to, from] }, 60000] }, null,
] });

const amountPaise = { $let: { vars: { amount: { $convert: { input: "$totalAmount", to: "decimal", onNull: null, onError: null } } },
  in: { $cond: [{ $gte: ["$$amount", 0] }, { $convert: {
    input: { $round: [{ $multiply: ["$$amount", 100] }, 0] }, to: "long", onNull: null, onError: null,
  } }, null] },
} };
const confirmedStages = ["ORDER_CONFIRMED", "CAPTAIN_ASSIGNED", "OUT_FOR_DELIVERY", "ARRIVING_SOON", "HANDOVER_VERIFIED", "DELIVERED"];
const reasons = ["changed_mind", "delivery_delay", "incorrect_details", "other"];
const knownStatuses = ["pending", "reached", "delivered", "cancelled"];
const query = (model, pipeline) => model.aggregate(pipeline).option({ maxTimeMS: 4800, allowDiskUse: true });
const totalRow = (group) => [{ $group: { _id: null, ...group } }];
const rows = (group, limit = 100) => [{ $group: group }, { $sort: { orders: -1, _id: 1 } }, { $limit: limit }];

async function booked(filter, period, calculatedAt, agingHours) {
  const group = {
    orders: { $sum: 1 }, delivered: sum(delivered), cancelled: sum(cancelled), outstanding: sum(owes),
    confirmed: sum({ $or: [{ $in: ["$deliveryStage", confirmedStages] }, { $in: ["ORDER_CONFIRMED", { $ifNull: ["$events.type", []] }] }] }),
    active: sum({ $in: ["$deliveryStatus", ["pending", "reached"]] }), unassigned: sum(unassigned),
    aging: sum({ $and: [unassigned, { $lte: ["$createdAt", new Date(calculatedAt - agingHours * 3600000)] }] }),
    outstandingAmount: sum(owes, { $ifNull: ["$amountPaise", 0] }),
    outstandingAmounts: sum({ $and: [owes, { $isNumber: "$amountPaise" }] }),
  };
  const [result] = await query(Order, [
    { $match: { ...filter, deliveryStatus: visible, createdAt: windows(period) } },
    { $project: { deliveryStatus: 1, deliveryStage: 1, paymentStatus: 1, captain: 1, branch: 1, createdAt: 1,
      "cancellation.reason": 1, "events.type": 1, amountPaise } },
    { $facet: {
      totals: totalRow(group),
      status: rows({ _id: { $cond: [{ $in: ["$deliveryStatus", knownStatuses] }, "$deliveryStatus", "unknown"] }, orders: { $sum: 1 } }, 5),
      daily: [{ $group: { _id: day("$createdAt", period), bookings: { $sum: 1 }, cancelled: sum(cancelled) } }, { $sort: { _id: 1 } }],
      branches: rows({ _id: "$branch", ...group }),
      cancellations: rows({ _id: { $cond: [{ $in: ["$cancellation.reason", reasons] }, "$cancellation.reason", "unspecified"] }, orders: sum(cancelled) }, 5),
      workload: [{ $match: { captain: { $type: "objectId" }, deliveryStatus: { $in: ["pending", "reached"] } } },
        ...rows({ _id: "$captain", orders: { $sum: 1 } }, 35)],
    } },
  ]);
  return result;
}

async function payments(filter, period) {
  const dates = windows(period);
  const failureFilter = { type: "PAYMENT_FAILED", at: dates };
  const [result] = await query(Order, [
    { $match: { ...filter, $or: [
      { paymentStatus: "paid", paidAt: dates },
      { paymentStatus: "paid", paidAt: null, createdAt: dates },
      { events: { $elemMatch: failureFilter } },
    ] } },
    { $project: {
      branch: 1, amountPaise, paymentDate: safeDate("$paidAt", "$createdAt"),
      included: { $and: [paid, between(safeDate("$paidAt", "$createdAt"), period)] },
      verified: { $and: [paid, between("$paidAt", period), { $eq: [{ $type: "$razorpayPaymentId" }, "string"] }, { $ne: ["$razorpayPaymentId", ""] }] },
      legacy: { $not: [isDate("$paidAt")] },
      failed: { $anyElementTrue: [{ $map: {
        input: { $ifNull: ["$events", []] }, as: "event",
        in: { $and: [{ $eq: ["$$event.type", "PAYMENT_FAILED"] }, between("$$event.at", period)] },
      } }] },
    } },
    { $facet: {
      totals: totalRow({
        paid: sum("$included"), verified: sum("$verified"), legacy: sum({ $and: ["$included", "$legacy"] }),
        failed: sum("$failed"), outcomes: sum({ $or: ["$verified", "$failed"] }),
        revenue: sum("$included", { $ifNull: ["$amountPaise", 0] }),
        amounts: sum({ $and: ["$included", { $isNumber: "$amountPaise" }] }),
      }),
      daily: [{ $match: { included: true } }, { $group: {
        _id: day("$paymentDate", period), revenue: { $sum: "$amountPaise" }, paid: { $sum: 1 },
      } }, { $sort: { _id: 1 } }],
      branches: [{ $match: { included: true } },
        ...rows({ _id: "$branch", orders: { $sum: 1 }, revenue: { $sum: "$amountPaise" } })],
    } },
  ]);
  return result;
}

async function fulfillment(filter, period) {
  const dates = windows(period);
  const completion = safeDate("$deliveredAt", { $cond: [paid, "$paidAt", null] });
  const validRating = { $and: [{ $isNumber: "$rating.score" }, { $gte: ["$rating.score", 1] }, { $lte: ["$rating.score", 5] }] };
  const [result] = await query(Order, [
    { $match: { ...filter, $or: [
      { deliveryStatus: "delivered", deliveredAt: dates },
      { deliveryStatus: "delivered", deliveredAt: null, paymentStatus: "paid", paidAt: dates },
      { assignedAt: dates }, { "rating.at": dates },
    ] } },
    { $project: { branch: 1, captain: 1,
      completion: { $and: [delivered, between(completion, period)] },
      legacy: { $not: [isDate("$deliveredAt")] },
      assignment: { $cond: [between("$assignedAt", period), duration("$createdAt", "$assignedAt"), null] },
      delivery: { $cond: [{ $and: [delivered, between(completion, period)] }, duration("$assignedAt", completion), null] },
      endToEnd: { $cond: [{ $and: [delivered, between(completion, period)] }, duration("$createdAt", completion), null] },
      rating: { $cond: [{ $and: [validRating, between("$rating.at", period)] }, "$rating.score", null] },
    } },
    { $facet: {
      totals: totalRow({
        completions: sum("$completion"), legacy: sum({ $and: ["$completion", "$legacy"] }),
        assignment: { $avg: "$assignment" }, nAssignment: sum({ $isNumber: "$assignment" }),
        delivery: { $avg: "$delivery" }, nDelivery: sum({ $isNumber: "$delivery" }),
        endToEnd: { $avg: "$endToEnd" }, nEndToEnd: sum({ $isNumber: "$endToEnd" }),
        percentiles: { $percentile: { input: "$endToEnd", p: [0.5, 0.9, 0.95], method: "approximate" } },
        averageRating: { $avg: "$rating" }, nRating: sum({ $isNumber: "$rating" }),
      }),
      branches: [{ $match: { completion: true } }, ...rows({
        _id: "$branch", orders: { $sum: 1 }, endToEnd: { $avg: "$endToEnd" }, samples: sum({ $isNumber: "$endToEnd" }),
      })],
      captains: [{ $match: { completion: true, captain: { $type: "objectId" } } }, ...rows({
        _id: "$captain", orders: { $sum: 1 }, delivery: { $avg: "$delivery" }, samples: sum({ $isNumber: "$delivery" }),
      }, 35)],
    } },
  ]);
  return result;
}

async function customers(filter, period, previous) {
  const [accountStats, bookingStats, retained] = await Promise.all([
    query(User, [{ $match: filter }, ...totalRow({ customers: { $sum: 1 }, newCustomers: sum(between("$createdAt", period)) })]),
    query(Order, [
      { $match: { ...filter, deliveryStatus: visible, createdAt: windows(period), user: { $type: "objectId" } } },
      { $group: { _id: "$user", bookings: { $sum: 1 } } },
      { $lookup: { from: "orders", localField: "_id", foreignField: "user", as: "previous",
        pipeline: [{ $match: { ...filter, deliveryStatus: visible, createdAt: { $lt: period.start } } }, { $project: { _id: 1 } }, { $limit: 1 }] } },
      ...totalRow({ activeCustomers: { $sum: 1 }, orders: { $sum: "$bookings" }, returning: sum({ $gt: [{ $size: "$previous" }, 0] }) }),
    ]),
    previous ? query(Order, [
      { $match: { ...filter, deliveryStatus: visible, createdAt: windows(previous), user: { $type: "objectId" } } },
      { $group: { _id: "$user" } },
      { $lookup: { from: "orders", localField: "_id", foreignField: "user", as: "following",
        pipeline: [{ $match: { ...filter, deliveryStatus: visible, createdAt: windows(period) } }, { $project: { _id: 1 } }, { $limit: 1 }] } },
      ...totalRow({ previousCustomers: { $sum: 1 }, retained: sum({ $gt: [{ $size: "$following" }, 0] }) }),
    ]) : [],
  ]);
  return { ...accountStats[0], ...bookingStats[0], ...retained[0] };
}

async function demand(filter, period) {
  const pipeline = [{ $match: { ...filter, deliveryStatus: visible, createdAt: windows(period) } },
    { $group: { _id: day("$createdAt", period), bookings: { $sum: 1 }, cancelled: sum(cancelled) } }, { $sort: { _id: 1 } }];
  return query(Order, pipeline);
}

async function labels(Model, ids, field) {
  if (!ids.length) return new Map();
  const names = await Model.find({ _id: { $in: ids } }).select(field).maxTimeMS(2500).lean();
  return new Map(names.map((entry) => [String(entry._id), safeLabel(field === "name" ? [entry.name?.firstName, entry.name?.lastName].filter(Boolean).join(" ") : entry[field])]));
}

const branchLabels = (ids) => labels(Branch, ids, "branchName");
const captainLabels = (ids) => labels(Captain, ids, "name");

module.exports = { booked, payments, fulfillment, customers, demand, branchLabels, captainLabels, amountPaise };
