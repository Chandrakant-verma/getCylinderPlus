const { sources } = require("../assistant/settings");
const { display } = require("./definitions");

const outcomes = ["grounded", "insufficient", "clarify", "unsupported", "unavailable"];
const lenses = ["summary", "comparison", "investigation", "method"];
const nextQuestions = {
  revenue: "How has paid revenue changed?", orders: "How many bookings were delivered?",
  delays: "Where should we investigate delivery delays?", forecasting: "Forecast booked demand for the next seven days.",
  branch: "How do branch fulfillment rates compare?", payments: "Which orders fall into payment reconciliation?",
};
const claim = { type: "object", additionalProperties: false, properties: {
  evidenceId: { type: "string" }, metricId: { type: "string" }, value: { type: "number" },
}, required: ["evidenceId", "metricId", "value"] };
const planSchema = { type: "object", additionalProperties: false, properties: {
  status: { type: "string", enum: outcomes }, lens: { type: "string", enum: lenses },
  evidenceIds: { type: "array", maxItems: 5, items: { type: "string" } },
  claims: { type: "array", maxItems: 8, items: claim },
  followUps: { type: "array", maxItems: 3, items: { type: "string", enum: Object.keys(nextQuestions) } },
}, required: ["status", "lens", "evidenceIds", "claims", "followUps"] };

const messages = {
  insufficient: "The available records and published sources do not support an answer to this question.",
  clarify: "Choose an authorized branch or an exact reporting period so I can look up the right evidence.",
  unsupported: "This workspace answers questions about recorded operations and booked demand. The requested information is outside that scope.",
  unavailable: "The information could not be verified right now. Try again or narrow the reporting period.",
  restricted: "This workspace protects credentials, private customer records, and administrative actions.",
};

function plan(raw, evidence, expectedTool) {
  if (typeof raw !== "string" || raw.length > 3300) return null;
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object" || Object.keys(value).length !== 5 || !outcomes.includes(value.status) || !lenses.includes(value.lens)
    || !Array.isArray(value.evidenceIds) || value.evidenceIds.length > 5 || new Set(value.evidenceIds).size !== value.evidenceIds.length
    || value.evidenceIds.some((id) => typeof id !== "string" || !evidence.has(id))
    || !Array.isArray(value.claims) || value.claims.length > 8 || !Array.isArray(value.followUps)
    || value.followUps.length > 3 || value.followUps.some((key) => !Object.hasOwn(nextQuestions, key))) return null;
  if (value.status !== "grounded") return value.evidenceIds.length || value.claims.length ? null : value;
  if (!value.evidenceIds.length || (expectedTool && !value.evidenceIds.some((id) => evidence.get(id).tool === expectedTool))) return null;
  const valid = value.claims.every((item) => {
    if (!item || typeof item !== "object" || Object.keys(item).length !== 3 || !value.evidenceIds.includes(item.evidenceId) || !Number.isFinite(item.value)) return false;
    const metrics = evidence.get(item.evidenceId)?.data.metrics;
    return metrics?.some(({ id, value }) => id === item.metricId && value === item.value);
  });
  return valid ? value : null;
}

function dto(status, now, commentary) {
  return { status, answer: messages[status] ?? "", keyFindings: [], metrics: [], citations: [], charts: [], recommendations: [],
    limitations: [], followUps: [], generatedAt: now, commentary };
}

function promptEvidence(row) {
  const { id, type, data } = row;
  if (type === "knowledge") return { id, title: data.title, text: data.text.slice(0, 1050), version: data.version };
  if (type === "inventory") return { id, metrics: data.metrics.map(({ id, value, unit }) => ({ id, value, unit })), forecastPeriod: data.forecastPeriod,
    movements: data.movements?.slice(0, 12), coverage: data.coverage };
  if (type === "definition") return { id, metric: data.metricId, definition: data.definition[3] };
  if (type === "forecast") {
    const item = data.forecast;
    return { id, forecast: item.status, model: item.model, horizon: item.horizon, through: item.trainingThrough, validation: item.validation };
  }
  if (type === "anomaly") return { id, anomalies: data.anomalies.anomalies.slice(0, 5).map(({ metric, date, observed, expected }) => ({ metric, date, observed, expected })) };
  if (type === "demand") return { id, training: data.history.observations.slice(-14).map(({ date, value }) => ({ date, value })) };
  return { id, tool: row.tool, metrics: data.metrics.map(({ id, value, unit, sampleSize }) => ({ id, value, unit, sampleSize })),
    comparison: data.comparison?.slice(0, 5).map(({ id, prior, delta }) => ({ id, prior, delta })),
    period: { from: data.period.from, through: data.period.through }, branchCount: data.branches?.length, reasons: data.reasons,
    captainAggregates: data.captains?.map(({ label, open, completed }) => ({ label, open, completed })),
  };
}

function cite(row) {
  const { id, type, data } = row;
  if (type === "knowledge") {
    const source = sources[data.sourceKey];
    return { id, kind: "knowledge", title: data.title, section: data.heading, version: data.version, source: source.title, href: source.href };
  }
  const title = ["metrics", "inventory"].includes(type) ? (data.metrics[0]?.name || "Business metrics")
    : { definition: data.definition?.[0], forecast: "Demand forecast", anomaly: "Business anomalies", demand: "Booked demand history" }[type];
  const period = data.period ?? data.anomalies?.period ?? data.history?.current;
  return { id, kind: "data", title, section: period ? `${period.from} to ${period.through} · ${period.timeZone}` : undefined, source: "getCylinder Intelligence" };
}

function render(candidate, evidence, now, commentary = "Gemini evidence plan") {
  if (candidate.status !== "grounded") return { ...dto(candidate.status, now, commentary), followUps: candidate.followUps.map((key) => nextQuestions[key]) };
  const chosen = candidate.evidenceIds.map((id) => evidence.get(id));
  const response = dto("grounded", now, commentary);
  const lensText = {
    summary: "The selected sources support these findings",
    comparison: "Compare these results using the periods shown with each source",
    investigation: "These observations can guide a review. They do not establish a cause",
    method: "The source material explains the calculation and its coverage",
  };
  response.answer = lensText[candidate.lens] + ".";
  response.citations = chosen.map(cite);
  for (const [index, row] of chosen.entries()) {
    const { data, type } = row;
    const note = `[${index + 1}]`;
    if (type === "knowledge") response.keyFindings.push(`${data.text.slice(0, 1700)} ${note}`);
    if (type === "definition") response.keyFindings.push(`${data.definition[0]}. ${data.definition[3]} ${note}`);
    if (type === "inventory") {
      response.metrics.push(...data.metrics.map((item) => ({ ...item, evidenceId: row.id })));
      response.keyFindings.push(...data.metrics.map((item) => `${item.name}: ${display(item.value, item.unit)}. ${note}`));
      if (data.movements) response.inventoryMoves = data.movements;
      if (data.forecastPeriod) response.keyFindings.push(`Forecast window ${data.forecastPeriod.from} to ${data.forecastPeriod.through}. ${note}`);
      response.limitations.push(...data.limitations);
      response.actions = [{ label: "View branch inventory", href: "/admins/inventory" }];
    }
    if (type === "metrics") {
      response.metrics.push(...data.metrics.map((item) => ({ ...item, evidenceId: row.id })));
      response.keyFindings.push(...data.metrics.slice(0, 3).map((item) => `${item.name}: ${display(item.value, item.unit)}. ${note}`));
      if (data.trend) response.charts.push({ id: row.id, kind: row.tool === "getRevenueAnalytics" ? "revenue" : "bookings", data: data.trend.slice(-90) });
      if (data.comparison?.length) (response.comparison ??= []).push(...data.comparison.map((item) => ({ ...item, evidenceId: row.id })));
      if (data.branches?.length) response.branches = data.branches;
      if (data.reasons?.length) response.reasons = data.reasons;
      if (data.captains?.length) response.captains = data.captains;
      response.limitations.push(...data.metrics.flatMap(({ limitations }) => limitations));
    }
    if (type === "forecast") {
      const forecast = data.forecast;
      response.forecast = { ...forecast, history: forecast.history.slice(-90) };
      response.keyFindings.push(forecast.status === "available" ? `Forecast based on ${forecast.trainingSize} complete days using ${forecast.model}. ${note}` : `${forecast.reason} ${note}`);
      response.limitations.push(...forecast.warnings);
    }
    if (type === "anomaly") {
      response.anomalies = data.anomalies.anomalies.slice(0, 15);
      response.keyFindings.push(data.anomalies.status === "insufficient" ? `Too few covered observations for anomaly comparison. ${note}` : response.anomalies.length ? `${response.anomalies.length} flagged dates in the displayed result. ${note}` : `No deviations met the detection criteria in the selected period. ${note}`);
      response.limitations.push(...data.anomalies.warnings);
    }
    if (type === "demand") response.charts.push({ id: row.id, kind: "demand", data: data.history.observations.slice(-90) });
  }
  response.followUps = candidate.followUps.map((key) => nextQuestions[key]);
  response.limitations = [...new Set(response.limitations)].slice(0, 10);
  return response;
}

module.exports = { planSchema, plan, promptEvidence, dto, render };
