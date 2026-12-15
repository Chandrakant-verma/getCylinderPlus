const { randomUUID } = require("node:crypto");
const { Conversation, AiRun, AiQuota } = require("../../models/assistant.models");
const HttpError = require("../errors");
const { cleanText } = require("./content");
const { redact } = require("./privacy");
const { answer, classify } = require("./orchestrator");

const turnLimit = 40;
const idle = 90 * 86400000;
const leaseLength = 50000;
const expiry = () => new Date(Date.now() + idle);
const rawTurn = (conversation, turnId) => conversation.turns.find((turn) => turn._id === turnId);

async function quota(owner, group, limit, ms) {
  const window = Math.floor(Date.now() / ms);
  const _id = `${owner}:${group}:${window}`;
  const filter = { _id, count: { $lt: limit } };
  const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * ms) } };
  try {
    await AiQuota.updateOne(filter, update, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    if (!(await AiQuota.updateOne(filter, update)).matchedCount) throw new HttpError(429, "Assistant usage limit reached. Try again shortly.");
  }
}

function turnDto(turn, expired = false) {
  return {
    id: turn._id, input: turn.input, createdAt: turn.createdAt, finishedAt: turn.finishedAt,
    status: expired ? "failed" : turn.status, result: turn.result, metadata: turn.metadata,
    error: expired ? "The response was interrupted. You can retry." : turn.error, feedback: turn.feedback?.value,
  };
}

function dto(row, full = false) {
  return {
    id: row._id, title: row.title, messageCount: row.messageCount, createdAt: row.createdAt, updatedAt: row.updatedAt,
    ...(full ? { turns: row.turns.map((turn) => turnDto(turn, turn.status === "pending" && row.active?.until <= new Date())) } : {}),
  };
}

function createConversationStore({ collection = Conversation, role = "user", getScopeKey, generate = answer, prepare = classify } = {}) {
  const running = new Map();
  const ownedBy = (subject) => ({ owner: subject?._id ?? subject, ...(getScopeKey ? { scopeKey: getScopeKey(subject) } : {}) });
  const scope = (subject, id) => ({ _id: id, ...ownedBy(subject), expiresAt: { $gt: new Date() } });
  const cappedQuota = (owner, key, limit, interval) => quota(owner, role === "user" ? key : `${role}:${key}`, limit, interval);

  async function owned(owner, id) {
    const row = await collection.findOne(scope(owner, id)).maxTimeMS(3000).lean();
    if (!row) throw new HttpError(404, "Conversation not found");
    return row;
  }

  async function list(owner, page) {
    const filter = { ...ownedBy(owner), expiresAt: { $gt: new Date() } };
    const limit = 12;
    const rows = await collection.find(filter).select("-turns -active -lastOrder")
      .sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit + 1).maxTimeMS(3000).lean();
    return { conversations: rows.slice(0, limit).map((row) => dto(row)), page, hasMore: rows.length > limit };
  }

  async function create(account, title) {
    const owner = account._id;
    await cappedQuota(owner, "conversation", 20, 3600000);
    const name = title ? redact(cleanText(title, 100, "conversation title"), account, 100) : "New conversation";
    return dto(await collection.create({ ...ownedBy(account), title: name || "New conversation", expiresAt: expiry() }), true);
  }

  async function rename(account, id, title) {
    const name = redact(cleanText(title, 100, "conversation title"), account, 100);
    if (!name) throw new HttpError(400, "Enter a conversation title");
    const row = await collection.findOneAndUpdate(scope(account, id), { $set: { title: name, expiresAt: expiry() } },
      { returnDocument: "after" }).lean();
    if (!row) throw new HttpError(404, "Conversation not found");
    return dto(row);
  }

  async function remove(owner, id) {
    if (!(await collection.deleteOne(scope(owner, id))).deletedCount) throw new HttpError(404, "Conversation not found");
    running.get(id)?.abort();
  }

  async function removeForOwner(owner) {
    for (const operation of running.values()) {
      if (String(operation.owner) === String(owner)) operation.abort();
    }
    await collection.deleteMany({ owner });
  }

  async function expireLease(owner, id, active) {
    if (!active?.leaseId || active.until > new Date()) return;
    await collection.updateOne({
      ...scope(owner, id), "active.leaseId": active.leaseId, "turns._id": active.turnId,
    }, {
      $set: { "turns.$.status": "failed", "turns.$.finishedAt": new Date(), "turns.$.error": "The response was interrupted. You can retry." },
      $unset: { active: 1 },
    });
  }

  function available(owner, id) {
    return { ...scope(owner, id), "active.leaseId": { $exists: false } };
  }

  async function send(account, id, turnId, input, retry = false, options = {}) {
    const owner = account._id;
    let row = await owned(account, id);
    if (row.active?.leaseId && row.active.until <= new Date()) {
      await expireLease(account, id, row.active);
      row = await owned(account, id);
    }
    const previous = rawTurn(row, turnId);
    if (previous && !retry) return { code: previous.status === "pending" ? 202 : 200, turn: turnDto(previous) };
    if (retry && !previous) throw new HttpError(404, "Message not found");
    if (retry && !["failed", "stopped"].includes(previous.status)) throw new HttpError(409, "This response cannot be retried");
    if (row.active?.leaseId) throw new HttpError(409, "Wait for the current response or stop it first");
    if (!retry && row.turns.length >= turnLimit) throw new HttpError(409, "Start a new conversation to continue");

    const original = retry ? previous.input : cleanText(input, 1800, "message");
    const safeInput = retry ? previous.input : redact(original, account);
    if (!safeInput) throw new HttpError(400, "Enter a message");
    const intent = retry ? previous.intent : prepare(original, row.lastOrder, options);
    if (!retry && intent.previous) intent.rememberedOrder = row.lastOrder;
    await cappedQuota(owner, "minute", 6, 60000);
    await cappedQuota(owner, "day", 60, 86400000);
    const leaseId = randomUUID();
    const now = new Date();
    const active = { turnId, leaseId, until: new Date(now.getTime() + leaseLength) };
    const next = retry
      ? await collection.findOneAndUpdate({
        ...available(account, id), turns: { $elemMatch: { _id: turnId, status: { $in: ["failed", "stopped"] } } },
      }, { $set: { active, expiresAt: expiry(), "turns.$.status": "pending" },
        $unset: { "turns.$.result": 1, "turns.$.metadata": 1, "turns.$.error": 1, "turns.$.finishedAt": 1 },
      }, { returnDocument: "after" }).lean()
      : await collection.findOneAndUpdate({
        ...available(account, id), "turns._id": { $ne: turnId }, [`turns.${turnLimit - 1}`]: { $exists: false },
      }, {
        $set: { active, expiresAt: expiry() }, $inc: { messageCount: 1 },
        $push: { turns: { _id: turnId, input: safeInput, intent, status: "pending", createdAt: now } },
      }, { returnDocument: "after" }).lean();
    if (!next) {
      const current = rawTurn(await owned(account, id), turnId);
      if (current && !retry) return { code: current.status === "pending" ? 202 : 200, turn: turnDto(current) };
      throw new HttpError(409, "Another response is in progress");
    }
    if (!retry && row.title === "New conversation" && next.turns.length === 1) {
      await collection.updateOne({ ...scope(account, id), title: "New conversation" },
        { $set: { title: safeInput.replace(/\s+/gu, " ").slice(0, 72) } });
    }

    const controller = new AbortController();
    controller.owner = owner;
    running.set(id, controller);
    const match = { ...scope(account, id), "active.leaseId": leaseId, "turns._id": turnId };
    try {
      const generated = await generate({
        input: safeInput, intent, account, lastOrder: intent.rememberedOrder, signal: controller.signal,
        history: next.turns.filter((turn) => turn._id !== turnId && turn.status === "completed").map(({ input: question }) => question),
      });
      const done = await collection.findOneAndUpdate(match, {
        $set: {
          "turns.$.status": generated.failed ? "failed" : "completed", "turns.$.finishedAt": new Date(),
          "turns.$.result": generated.result, "turns.$.metadata": generated.metadata,
          ...(generated.nextOrder ? { lastOrder: generated.nextOrder } : {}),
        }, $unset: { active: 1 },
      }, { returnDocument: "after" }).lean();
      if (done) {
        await AiRun.create({ ...generated.metrics, role }).catch(() => console.warn("Assistant metrics could not be stored"));
        return { code: retry ? 200 : 201, turn: turnDto(rawTurn(done, turnId)) };
      }
      const current = rawTurn(await owned(account, id), turnId);
      return { code: current.status === "pending" ? 202 : 200, turn: turnDto(current) };
    } catch (error) {
      await collection.updateOne(match, {
        $set: { "turns.$.status": "failed", "turns.$.finishedAt": new Date(), "turns.$.error": "The response was interrupted. You can retry." },
        $unset: { active: 1 },
      });
      throw error;
    } finally {
      if (running.get(id) === controller) running.delete(id);
    }
  }

  async function stop(owner, id, turnId) {
    const controller = running.get(id);
    const row = await collection.findOneAndUpdate({
      ...scope(owner, id), "active.turnId": turnId, turns: { $elemMatch: { _id: turnId, status: "pending" } },
    }, { $set: { "turns.$.status": "stopped", "turns.$.finishedAt": new Date() }, $unset: { active: 1 } },
    { returnDocument: "after" }).lean();
    if (row) controller?.abort();
    const turn = rawTurn(row ?? await owned(owner, id), turnId);
    if (!turn) throw new HttpError(404, "Message not found");
    return turnDto(turn);
  }

  async function feedback(owner, id, turnId, value) {
    const row = await collection.findOneAndUpdate({
      ...scope(owner, id), turns: { $elemMatch: { _id: turnId, status: "completed" } },
    }, { $set: { "turns.$.feedback": { value, at: new Date() }, expiresAt: expiry() } }, { returnDocument: "after" }).lean();
    if (!row) throw new HttpError(404, "Completed response not found");
    return turnDto(rawTurn(row, turnId));
  }

  return { list, create, get: async (owner, id) => dto(await owned(owner, id), true), rename, remove, removeForOwner, send, stop, feedback };
}

module.exports = { ...createConversationStore(), createConversationStore, quota };
