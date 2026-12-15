const Order = require("../models/order.model");
const { visible } = require("./order-visibility");
const { dateRange } = require("./record-query.service");
const { amountPaise } = require("./intelligence/queries");
const { branchFilter, scope } = require("./intelligence/access");

const month = (date) => ({ $dateToString: { format: "%Y-%m", date, timezone: "Asia/Kolkata", onNull: null } });
const isDate = (field) => ({ $eq: [{ $type: field }, "date"] });
const paid = { $eq: ["$paymentStatus", "paid"] };
const delivered = { $eq: ["$deliveryStatus", "delivered"] };
const cancelled = { $eq: ["$deliveryStatus", "cancelled"] };
const sum = (condition, value = 1) => ({ $sum: { $cond: [condition, value, 0] } });
const isAssigned = { $ne: [{ $ifNull: ["$captain", null] }, null] };
const duration = (start, end) => ({ $cond: [
  { $and: [isDate(start), isDate(end), { $gte: [end, start] }] },
  { $divide: [{ $subtract: [end, start] }, 60000] }, null,
] });
const status = { $switch: {
  branches: [
    { case: { $and: [{ $eq: ["$deliveryStatus", "pending"] }, isAssigned] }, then: "active" },
    ...["pending", "reached", "delivered", "cancelled"].map((value) => ({ case: { $eq: ["$deliveryStatus", value] }, then: value })),
  ],
  default: "unknown",
} };

function within(field, range) {
  return range ? { $and: [isDate(field), ...Object.entries(range).map(([op, date]) => ({ [op]: [field, date] }))] } : true;
}

async function dashboard(query, account) {
  const range = dateRange(query);
  const bookingInRange = within("$createdAt", range);
  const revenueInRange = { $and: [paid, within("$paymentDate", range)] };
  const permitted = account ? await branchFilter(scope(account), query.branch) : {};
  const firstMatch = [{ $match: { deliveryStatus: visible, ...permitted, ...(range ? { $or: [{ createdAt: range }, { paymentStatus: "paid", paidAt: range }] } : {}) } }];
  const [raw] = await Order.aggregate([
    ...firstMatch,
    { $set: {
      paymentDate: { $ifNull: ["$paidAt", "$createdAt"] },
      completionDate: { $cond: [delivered, { $ifNull: ["$deliveredAt", { $cond: [paid, "$paidAt", null] }] }, null] },
      status, amountPaise,
    } },
    { $set: {
      booked: bookingInRange, revenue: revenueInRange,
      assignmentMinutes: duration("$createdAt", "$assignedAt"),
      fulfillmentMinutes: duration("$createdAt", "$completionDate"),
      deliveryMinutes: duration("$assignedAt", "$completionDate"),
      travelMinutes: duration("$startedAt", "$completionDate"),
    } },
    { $facet: {
      counts: [
        { $match: { booked: true } }, { $group: { _id: "$status", count: { $sum: 1 } } },
      ],
      revenue: [{ $group: { _id: null, amount: sum("$revenue", "$amountPaise") } }],
      bookingsByMonth: [
        { $match: { booked: true, createdAt: { $type: "date" } } },
        { $group: { _id: month("$createdAt"), value: { $sum: 1 } } }, { $sort: { _id: -1 } }, { $limit: 12 },
      ],
      revenueByMonth: [
        { $match: { revenue: true, paymentDate: { $type: "date" } } },
        { $group: { _id: month("$paymentDate"), value: { $sum: "$amountPaise" } } }, { $sort: { _id: -1 } }, { $limit: 12 },
      ],
      branches: [
        { $match: { $or: [{ booked: true }, { revenue: true }] } },
        { $group: {
          _id: "$branch", orders: sum("$booked"), delivered: sum({ $and: ["$booked", delivered] }),
          cancelled: sum({ $and: ["$booked", cancelled] }), revenue: sum("$revenue", "$amountPaise"),
          avgFulfillmentMinutes: { $avg: { $cond: ["$booked", "$fulfillmentMinutes", null] } },
          fulfillmentSamples: sum({ $and: ["$booked", { $isNumber: "$fulfillmentMinutes" }] }),
        } },
        { $sort: { orders: -1, revenue: -1, _id: 1 } }, { $limit: 100 },
        { $lookup: { from: "branches", localField: "_id", foreignField: "_id", as: "branch" } },
        { $set: { name: { $ifNull: [{ $first: "$branch.branchName" }, "Unknown branch"] } } }, { $unset: "branch" },
      ],
      durations: [
        { $match: { booked: true } },
        { $group: {
          _id: null, avgBookingToAssignment: { $avg: "$assignmentMinutes" }, avgAssignmentToDelivery: { $avg: "$deliveryMinutes" },
          avgFulfillment: { $avg: "$fulfillmentMinutes" }, avgTravel: { $avg: "$travelMinutes" },
          assignmentSamples: sum({ $isNumber: "$assignmentMinutes" }), deliverySamples: sum({ $isNumber: "$deliveryMinutes" }),
          fulfillmentSamples: sum({ $isNumber: "$fulfillmentMinutes" }), travelSamples: sum({ $isNumber: "$travelMinutes" }),
          ratingAverage: { $avg: "$rating.score" }, ratingCount: sum({ $isNumber: "$rating.score" }),
        } },
        { $unset: "_id" },
      ],
      cancellationReasons: [
        { $match: { booked: true, deliveryStatus: "cancelled" } },
        { $group: { _id: { $ifNull: ["$cancellation.reason", "unspecified"] }, count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
      ],
      captains: [
        { $match: { booked: true, captain: { $type: "objectId" }, deliveryStatus: { $in: ["delivered", "cancelled"] } } },
        { $group: { _id: "$captain", closedAssignments: { $sum: 1 }, completed: sum(delivered) } },
        { $sort: { closedAssignments: -1, _id: 1 } }, { $limit: 50 },
        { $lookup: { from: "captains", localField: "_id", foreignField: "_id", as: "captain" } },
        { $set: { name: { $first: "$captain.name" } } }, { $unset: "captain" },
      ],
    } },
  ]).option({ maxTimeMS: 6000 });
  const counts = Object.fromEntries(raw.counts.map(({ _id, count }) => [_id, count]));
  const total = raw.counts.reduce((sum, { count }) => sum + count, 0);
  return {
    counts, total, paid: Number(raw.revenue[0]?.amount ?? 0) / 100, bookingsByMonth: raw.bookingsByMonth, revenueByMonth: raw.revenueByMonth.map(({ value, ...row }) => ({ ...row, value: Number(value) / 100 })),
    branches: raw.branches.map(({ revenue, ...row }) => ({ ...row, revenue: Number(revenue) / 100 })), durations: raw.durations[0] ?? {}, cancellationReasons: raw.cancellationReasons,
    cancellationRate: total ? (counts.cancelled ?? 0) / total : null,
    captains: raw.captains.map((captain) => ({ ...captain, completionRate: captain.completed / captain.closedAssignments })),
  };
}

module.exports = { dashboard };
