const Ticket = require("../models/support.model");
const Order = require("../models/order.model");
const Admin = require("../models/admin.model");
const { scope, baseFilter } = require("./intelligence/access");
const { visible } = require("./order-visibility");
const { cleanText } = require("./assistant/content");
const { quota } = require("./assistant/conversations");
const HttpError = require("./errors");

const categories = ["delivery", "payment", "cancellation", "account", "quality", "other"];
const statuses = ["open", "in_progress", "awaiting_customer", "resolved", "closed"];
const transitions = {
  open: ["open", "in_progress", "awaiting_customer", "resolved"], in_progress: ["in_progress", "awaiting_customer", "resolved"],
  awaiting_customer: ["awaiting_customer", "in_progress", "resolved"], resolved: ["resolved", "in_progress", "closed"], closed: [],
};
const priorities = ["normal", "high"];
const maxEntries = 40;

function permit(role, account) {
  return role === "admin" ? baseFilter(scope(account)) : { user: account._id };
}

function publicTicket(row, full = false) {
  return { id: row._id, reference: `SUP-${String(row._id).slice(-10).toUpperCase()}`, branch: row.branch,
    order: row.order, subject: row.subject, category: row.category, status: row.status, priority: row.priority,
    createdAt: row.createdAt, updatedAt: row.updatedAt, ...(full ? { description: row.description, entries: row.entries } : {}) };
}

async function list(role, account, { status, page = 1, search }) {
  const filter = permit(role, account);
  if (status) filter.status = status;
  if (search) {
    const pattern = search.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    filter.subject = new RegExp(pattern, "iu");
  }
  const rows = await Ticket.find(filter).select("-entries -description")
    .sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * 15).limit(16).maxTimeMS(3500).lean();
  return { tickets: rows.slice(0, 15).map((row) => publicTicket(row)), hasMore: rows.length > 15, page };
}

async function get(role, account, id) {
  const row = await Ticket.findOne({ ...permit(role, account), _id: id }).maxTimeMS(3200).lean();
  if (!row) throw new HttpError(404, "Support ticket not found");
  return publicTicket(row, true);
}

async function create(account, { orderId, requestId, subject, description, category }) {
  const key = { user: account._id, requestId };
  const prior = await Ticket.findOne(key).maxTimeMS(3000).lean();
  if (prior) return { ticket: publicTicket(prior, true), replay: true };
  const order = orderId && await Order.findOne({ _id: orderId, user: account._id, deliveryStatus: visible }).select("branch").maxTimeMS(3000).lean();
  if (orderId && !order) throw new HttpError(404, "Order not found");
  const branch = order?.branch ?? account.branch;
  if (!branch) throw new HttpError(409, "Branch coverage is required for this support request");
  await quota(account.id, "support-create", 12, 3600000);
  try {
    const ticket = await Ticket.create({ ...key, branch, order: order?._id, category,
      subject: cleanText(subject, 100, "ticket subject"), description: cleanText(description, 2000, "ticket description"),
      status: "open", priority: "normal", outbox: [{ _id: requestId, audience: "admin", at: new Date() }],
    });
    return { ticket: publicTicket(ticket, true), replay: false };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const duplicate = await Ticket.findOne(key).lean();
    if (!duplicate) throw error;
    return { ticket: publicTicket(duplicate, true), replay: true };
  }
}

async function reply(role, account, id, input) {
  const match = { _id: id, ...permit(role, account) };
  const row = await Ticket.findOne(match).maxTimeMS(3000).lean();
  if (!row) throw new HttpError(404, "Support ticket not found");
  if (row.entries.some(({ _id, role: sender }) => _id === input.requestId && sender === role)) return publicTicket(row, true);
  if (row.entries.length >= maxEntries || row.status === "closed") throw new HttpError(409, "This ticket can no longer receive messages");
  const message = cleanText(input.message, 1600, "reply", false);
  const next = role === "admin" ? input.status ?? (message ? "awaiting_customer" : row.status)
    : input.status === "closed" && row.status === "resolved" ? "closed" : row.status === "open" ? "open" : "in_progress";
  if (role === "admin" && !transitions[row.status].includes(next)) throw new HttpError(409, "This ticket status transition is unavailable");
  if (role === "user" && input.status !== undefined && next !== "closed") throw new HttpError(409, "Only resolved tickets can be closed");
  const priority = role === "admin" ? input.priority ?? row.priority : row.priority;
  if (!message && next === row.status && priority === row.priority) throw new HttpError(400, "Enter a message or change the ticket status");
  await quota(account.id, `support-reply:${role}`, 45, 3600000);
  const at = new Date();
  const saved = await Ticket.findOneAndUpdate({ ...match, version: row.version }, {
    $set: { status: next, priority }, $inc: { version: 1 },
    $push: { entries: { _id: input.requestId, role, text: message, status: next, at },
      outbox: { _id: `${role}:${input.requestId}`, audience: role === "admin" ? "user" : "admin", at } },
  }, { returnDocument: "after" }).maxTimeMS(3000).lean();
  if (saved) return publicTicket(saved, true);
  const current = await get(role, account, id);
  if (current.entries.some(({ _id, role: sender }) => _id === input.requestId && sender === role)) return current;
  throw new HttpError(409, "The ticket changed. Refresh it and resend your reply.");
}

async function publishSupport(io) {
  const { publishInbox } = require("./notifications.service");
  const rows = await Ticket.find({ "outbox.0": { $exists: true } }).select("user branch +outbox").sort({ _id: 1 }).limit(25).maxTimeMS(3000).lean();
  for (const ticket of rows) {
    for (const event of ticket.outbox) {
      const audience = event.audience === "user" ? [["user", ticket.user]]
        : (await Admin.find({ $or: [{ intelligenceBranches: { $exists: false } }, { intelligenceBranches: ticket.branch }] }).select("_id").lean())
          .map(({ _id }) => ["admin", _id]);
      await publishInbox(io, { eventId: `${ticket._id}:${event._id}`, type: "SUPPORT_UPDATED", title: "Support ticket updated",
        message: "Open the support ticket to see its latest status or reply.", ticketId: ticket._id, at: event.at, recipients: audience });
      await Ticket.updateOne({ _id: ticket._id }, { $pull: { outbox: { _id: event._id } } }, { timestamps: false });
    }
  }
}

module.exports = { categories, statuses, priorities, list, get, create, reply, publishSupport };
