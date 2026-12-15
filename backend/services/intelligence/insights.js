const { display } = require("./definitions");

const minimum = () => Math.max(5, Math.min(1000, Number(process.env.BI_INSIGHT_MIN_SAMPLE) || 10));
const significance = () => Math.max(5, Math.min(200, Number(process.env.BI_INSIGHT_CHANGE_PERCENT) || 20));
const define = {
  revenue: ["Paid revenue changed", "Revenue", "Review captured receipts for both periods.", "Reconcile the change in recorded collections.", "/admins/ordersList?payment=paid"],
  cancellation: ["Cancellation rate increased", "Cancellations", "Review recorded causes and affected bookings.", "Identify categories that warrant a closer review.", "/admins/ordersList?status=cancelled"],
  fulfillmentMinutes: ["Fulfillment duration increased", "Delivery", "Review assignment times and completed timelines in the selected branches.", "Locate the stage where additional time was recorded.", "/admins/ordersList?status=delivered"],
  aging: ["Unassigned bookings need review", "Workload", "Review the oldest unassigned bookings and current captain availability.", "Identify bookings that may need assignment attention.", "/admins/ordersList?status=pending"],
  paymentFailures: ["Recorded payment failures need review", "Payments", "Reconcile affected orders and review signed failure events.", "Identify payment follow-up work that is still open.", "/admins/audit"],
  bookings: ["Booking volume changed", "Demand", "Review booking trends by branch before planning delivery capacity.", "Align planning discussion with measured booking demand.", "/admins/analyze?view=forecast"],
  rating: ["Recorded delivery rating decreased", "Customer satisfaction", "Compare the ratings and response counts for both periods.", "Identify changes in received customer feedback.", "/admins/ordersList?status=delivered"],
};

function observe(snapshot) {
  const metrics = new Map(snapshot.metrics.map((item) => [item.id, item]));
  const prior = new Map(snapshot.prior.map((item) => [item.id, item]));
  const change = new Map(snapshot.comparison.map((item) => [item.id, item]));
  const limit = minimum();
  const threshold = significance();
  const p = (id) => change.get(id)?.percentChange;
  const both = (id) => Math.min(metrics.get(id)?.sampleSize ?? 0, prior.get(id)?.sampleSize ?? 0) >= limit;
  const flags = {
    revenue: both("revenue") && Math.abs(p("revenue") ?? 0) >= threshold,
    cancellation: both("cancellation") && change.get("cancellation")?.percentagePoints >= 5,
    fulfillmentMinutes: both("fulfillmentMinutes") && p("fulfillmentMinutes") >= threshold,
    aging: (metrics.get("aging")?.sampleSize ?? 0) >= limit && metrics.get("aging").value >= Math.max(3, limit / 3),
    paymentFailures: (metrics.get("paymentFailures")?.sampleSize ?? 0) >= limit && metrics.get("paymentFailures").value >= 3,
    bookings: both("bookings") && Math.abs(p("bookings") ?? 0) >= threshold,
    rating: both("rating") && change.get("rating")?.delta <= -0.5,
  };
  const findings = Object.keys(define).filter((key) => flags[key]).map((key) => {
    const [title, category, action, benefit, href] = define[key];
    const current = metrics.get(key);
    const baseline = prior.get(key);
    const comparative = !["aging", "paymentFailures"].includes(key);
    const priority = key === "aging" || (key === "cancellation" && change.get(key).percentagePoints >= 10) ? "high" : "review";
    return { id: `insight-${key}`, title, category, priority, current,
      prior: comparative ? baseline : null, comparison: comparative ? change.get(key) : null,
      observation: comparative ? `${display(baseline.value, current.unit)} previously and ${display(current.value, current.unit)} in the selected period.` : display(current.value, current.unit),
      limitations: ["This observation does not establish a cause."], calculatedAt: snapshot.calculatedAt,
      recommendation: { action, objective: category, benefit, priority, href, evidence: [key],
        assumptions: ["Review the relevant records and current operating context before making changes."],
        limitations: ["The expected benefit is qualitative. No cost or ROI estimate is available."] },
    };
  });
  const eligible = snapshot.branches.filter((branch) => branch.bookings >= limit && branch.fulfillmentRate !== null)
    .sort((a, b) => a.fulfillmentRate - b.fulfillmentRate);
  if (eligible.length > 1) {
    const left = eligible[0], right = eligible.at(-1);
    if (right.fulfillmentRate - left.fulfillmentRate >= 15) findings.push({
      id: "insight-branch-variance", title: "Branch fulfillment rates differ", category: "Branch operations", priority: "review",
      current: metrics.get("fulfillment"), branchEvidence: [left, right],
      observation: `${left.name} recorded ${display(left.fulfillmentRate, "percent")} and ${right.name} recorded ${display(right.fulfillmentRate, "percent")} for the booking cohort.`,
      limitations: ["This comparison is descriptive and depends on cohort maturity."], calculatedAt: snapshot.calculatedAt,
      recommendation: { action: "Review cohort age, cancellation reasons and recorded assignment delays across these branches.",
        objective: "Branch operations", benefit: "Identify where further investigation is warranted.", priority: "review",
        href: "/admins/ordersList", evidence: ["fulfillment"], assumptions: ["Each branch met the minimum booking sample."], limitations: ["No cause is established."] },
    });
  }
  return findings;
}

module.exports = { observe };
