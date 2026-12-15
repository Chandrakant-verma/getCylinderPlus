const Branch = require("../../models/branch.model");
const { Inventory, InventoryMovement } = require("../../models/inventory.models");
const { branchFilter } = require("./access");
const { forecastDemand } = require("./series");
const { metric } = require("./definitions");
const { demand } = require("./queries");
const { select } = require("./periods");

const names = ["getInventoryOverview", "getBranchInventory", "getInventoryMovements", "getStockCoverage", "getDemandSupplyComparison"];
const planning = new Set(names.slice(3));

async function evidence(name, access, selection, now, horizon) {
  const match = await branchFilter(access, selection.branch);
  const filter = match.branch ? { _id: match.branch } : {};
  const [branches, actual] = await Promise.all([
    Branch.find(filter).select("_id").limit(101).maxTimeMS(2800).lean(),
    Inventory.find({ ...filter, initialized: true }).select(name === "getInventoryMovements" ? "+pending" : "-pending -bookings").limit(101).maxTimeMS(3000).lean(),
  ]);
  const full = branches.length > 0 && branches.length <= 100 && actual.length === branches.length;
  const official = actual.length <= 100 && actual.length > 0;
  const completeForPlanning = full && actual.every((stock) => stock.enabled);
  const filters = { branch: selection.branch ?? null };
  const window = select(selection, now).current;
  const total = (field) => actual.reduce((sum, row) => sum + row[field], 0);
  const reported = (id, value, coverage = full ? "all authorized branches initialized" : "partial branch coverage") => metric(id, value,
    window, filters, now, { sampleSize: official ? actual.length : null, coverage, limitations: value === null ? ["There is insufficient reconciled stock coverage."] : [] });
  const physical = official ? total("physical") : null;
  const reserved = official ? total("reserved") : null;
  const available = physical === null ? null : physical - reserved;
  const metrics = [reported("stockPhysical", physical), reported("stockReserved", reserved), reported("stockAvailable", available)];
  const data = { type: "inventory", period: window, calculatedAt: now, filters, metrics, enabledBranches: actual.filter(({ enabled }) => enabled).length,
    branchCount: branches.length, initializedBranches: actual.length, coverage: completeForPlanning ? "enforced" : "incomplete", limitations: [] };
  if (name === "getInventoryMovements") {
    const bounds = { $gte: window.start, $lt: window.end };
    const stockMoves = await InventoryMovement.find({ ...match, at: bounds }).select("type quantity at").sort({ at: -1, _id: -1 }).limit(30).maxTimeMS(3500).lean();
    const fresh = actual.flatMap((row) => row.pending.filter(({ at }) => at >= window.start && at < window.end));
    const merged = new Map([...fresh, ...stockMoves].map((row) => [row._id, row]));
    data.movements = [...merged.values()].sort((a, b) => b.at - a.at).slice(0, 30).map(({ at, type, quantity }) => ({ at, type, quantity }));
    data.limitations.push("This view includes at most the 30 most recent movements in the period.");
  }
  if (planning.has(name)) {
    const model = completeForPlanning ? await forecastDemand(access, { ...filters, branch: filters.branch || undefined, preset: "last30" }, horizon, { now }) : null;
    const usable = model?.status === "available" && model.points[0]?.date === select({ preset: "today" }, now).current.from;
    const todayBooked = usable ? (await demand(match, select({ preset: "today" }, now).current))[0]?.bookings ?? 0 : null;
    const linked = usable ? model.points.reduce((sum, row, i) => sum + Math.max(0, row.predicted - (i === 0 ? todayBooked : 0)), 0) : null;
    data.metrics.push(reported("plannedDemand", linked), reported("stockGap", linked === null ? null : Math.max(0, linked - available)),
      reported("stockDays", linked > 0 ? available / (linked / horizon) : null));
    data.forecastPeriod = usable ? { from: model.points[0].date, through: model.points.at(-1).date, model: model.model } : null;
    data.limitations.push("Available stock already excludes existing reservations. Today\u0027s recorded bookings are subtracted from today\u0027s projected demand before the comparison.",
      "Confirmed inbound stock, lead times, and safety-stock targets are unavailable. Use this comparison for demand planning.");
  }
  return data;
}

module.exports = { names, evidence };
