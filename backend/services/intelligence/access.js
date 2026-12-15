const { Types } = require("mongoose");
const Branch = require("../../models/branch.model");
const HttpError = require("../errors");

const isId = (value) => typeof value === "string" && /^[a-f\d]{24}$/iu.test(value);

function scope(account) {
  if (!account?._id) throw new HttpError(401, "Administrator authorization required");
  const branches = account.intelligenceBranches?.map(String).sort() ?? null;
  return { owner: String(account._id), branches, fingerprint: branches === null ? "global" : `branches:${branches.join(",")}` };
}

function baseFilter(access) {
  return access.branches === null ? {} : { branch: { $in: access.branches.map((id) => new Types.ObjectId(id)) } };
}

async function branchFilter(access, branch) {
  if (branch === undefined || branch === "") return baseFilter(access);
  if (!isId(branch)) throw new HttpError(400, "Invalid branch filter");
  const id = branch.toLowerCase();
  if ((access.branches !== null && !access.branches.includes(id)) || !await Branch.exists({ _id: id }).maxTimeMS(2500)) {
    throw new HttpError(404, "Branch is unavailable for this workspace");
  }
  return { branch: new Types.ObjectId(id) };
}

function safeLabel(value) {
  return String(value ?? "").normalize("NFKC").replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, " ").trim().slice(0, 80);
}

async function branchChoices(access) {
  const branches = access.branches === null ? {} : { _id: { $in: access.branches } };
  const rows = await Branch.find(branches).select("branchName").limit(101).sort({ branchName: 1, _id: 1 }).maxTimeMS(2500).lean();
  return rows.slice(0, 100).map((row) => ({ id: String(row._id), name: safeLabel(row.branchName) || "Unnamed branch" }));
}

module.exports = { scope, baseFilter, branchFilter, branchChoices, isId, safeLabel };
