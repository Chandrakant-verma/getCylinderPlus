const { PDFDocument } = require("pdfkit");
const { display } = require("./definitions");
const HttpError = require("../errors");

function csvCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const content = String(value).replace(/[\u0000-\u001F\u007F]/gu, " ");
  const escaped = /^[\s\uFEFF]*[=+\-@]/u.test(content) ? "'" + content : content;
  return '"' + escaped.replaceAll('"', '""') + '"';
}

function csv(report) {
  const { result } = report;
  const lines = [["section", "metric", "name", "value", "unit", "from", "through", "timezone", "sample", "coverage"]];
  for (const item of result.metrics) {
    lines.push(["metrics", item.id, item.name, item.value, item.unit, item.window.from, item.window.through, item.window.timeZone, item.sampleSize, item.coverage]);
  }
  for (const item of result.branches) {
    for (const [key, unit] of [["bookings", "orders"], ["revenuePaise", "paise"], ["fulfillmentRate", "percent"]]) {
      lines.push(["branch", key, item.name, item[key], unit, result.period.from, result.period.through, result.period.timeZone, item.bookings, "recorded"]);
    }
  }
  for (const point of result.forecast?.points ?? []) {
    for (const key of ["predicted", "lower", "upper"]) {
      lines.push(["forecast", key, "Booked cylinder demand", point[key], "cylinders", point.date, point.date, result.forecast.timeZone, result.forecast.trainingSize, "forecast"]);
    }
  }
  return "\uFEFF" + lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const safe = (value) => String(value ?? "").normalize("NFKC").replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/gu, " ").slice(0, 1150);
const bold = (doc) => doc.font("Helvetica-Bold");
const normal = (doc) => doc.font("Helvetica");
function room(doc, height) { if (doc.y + height > 774) doc.addPage(); }
function heading(doc, label) {
  room(doc, 45);
  bold(doc).fontSize(14).fillColor("#123b32").text(safe(label));
  doc.moveDown(0.35);
}
function paragraph(doc, value) {
  room(doc, 27);
  normal(doc).fontSize(9.5).fillColor("#243541").text(safe(value), { lineGap: 2 });
  doc.moveDown(0.35);
}
function graph(doc, values, field, label) {
  const points = values.filter((row) => Number.isFinite(row[field])).slice(-90);
  if (!points.length) return;
  room(doc, 142);
  const x = 55, y = doc.y + 14, width = 465, height = 82;
  const max = Math.max(1, ...points.map((row) => row[field]));
  doc.save().lineWidth(0.65).strokeColor("#cddbd8").rect(x, y, width, height).stroke();
  doc.lineWidth(1.55).strokeColor("#047453");
  const step = width / Math.max(1, points.length - 1);
  for (const [i, point] of points.entries()) {
    const px = x + i * step, py = y + height - point[field] / max * height;
    if (i === 0) doc.moveTo(px, py);
    else doc.lineTo(px, py);
  }
  if (points.length === 1) doc.lineTo(x + 3, y + height - points[0][field] / max * height);
  doc.stroke().restore();
  doc.y = y + height + 8;
  paragraph(doc, `${label} | ${points[0].date} – ${points.at(-1).date}`);
}

async function pdf(report, title) {
  const result = report.result;
  if (!result) throw new HttpError(409, "This report is still processing");
  const doc = new PDFDocument({ size: "A4", margin: 48, bufferPages: true, info: { Title: title, Author: "getCylinder Intelligence" } });
  const chunks = [];
  const complete = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  bold(doc).fillColor("#047453").fontSize(11).text("getCylinder Intelligence");
  doc.moveDown(0.35);
  bold(doc).fontSize(25).fillColor("#0f172a").text(title);
  paragraph(doc, `${result.period.from} to ${result.period.through} | ${result.period.timeZone}${result.period.partial ? " | partial period" : ""}`);
  paragraph(doc, `Prepared ${new Date(result.generatedAt).toISOString()} | ${result.source}`);
  heading(doc, "Executive summary");
  paragraph(doc, result.headline);
  heading(doc, "Core business metrics");
  for (const item of result.metrics.filter(({ id }) => ["revenue", "bookings", "delivered", "fulfillment", "cancellation", "outstanding", "rating"].includes(id))) {
    paragraph(doc, `${item.name}   ${display(item.value, item.unit)}   |   ${item.sampleSize ?? "—"} records   |   ${item.basis}`);
  }
  heading(doc, "Revenue and booking trends");
  graph(doc, result.daily, "revenuePaise", "Daily paid order revenue in paise");
  graph(doc, result.daily, "bookings", "Daily bookings");
  heading(doc, "Branch operations");
  for (const row of result.branches.slice(0, 16)) {
    paragraph(doc, `${row.name} | ${row.bookings} bookings | ${display(row.revenuePaise, "paise")} paid | ${display(row.fulfillmentRate, "percent")} fulfillment`);
  }
  if (!result.branches.length) paragraph(doc, "No recorded branch activity in the reporting period.");
  heading(doc, "Delivery, cancellations and ratings");
  for (const item of result.metrics.filter(({ id }) => ["assignment", "delivery", "fulfillmentMinutes", "p90Delivery", "rating", "ratingCount"].includes(id))) {
    paragraph(doc, `${item.name} | ${display(item.value, item.unit)} | sample ${item.sampleSize ?? "unavailable"}`);
  }
  for (const row of result.reasons) paragraph(doc, `${row.reason.replaceAll("_", " ")} | ${row.count} records`);
  heading(doc, "Anomalies and demand planning");
  if (!result.anomalies?.length) paragraph(doc, result.anomalyCoverage?.status === "insufficient"
    ? "Too few covered observations for anomaly comparison." : "No deviations met the detection threshold in this report.");
  for (const row of result.anomalies ?? []) paragraph(doc, `${row.date} | ${row.name} | observed ${display(row.observed, row.unit)} | expected ${display(row.expected, row.unit)}`);
  if (result.forecast?.points.length) graph(doc, result.forecast.points, "predicted", "Predicted booked demand in cylinders");
  if (result.forecast && !result.forecast.points.length) paragraph(doc, result.forecast.reason);
  for (const warning of result.forecast?.warnings ?? []) paragraph(doc, warning);
  heading(doc, "Evidence and recommended actions");
  if (!result.observations.length) paragraph(doc, "The measured changes did not meet the configured insight thresholds.");
  for (const item of result.observations) {
    paragraph(doc, `${item.title} | ${item.observation} Evidence: ${item.current.name}.`);
    paragraph(doc, item.recommendation.action);
  }
  heading(doc, "Metric definitions and measurement coverage");
  for (const item of result.metrics) paragraph(doc, `${item.name} | ${item.definition} Coverage: ${item.coverage}.`);
  const pages = doc.bufferedPageRange();
  for (let i = pages.start; i < pages.start + pages.count; i += 1) {
    doc.switchToPage(i);
    normal(doc).fontSize(8).fillColor("#59676b").text(`getCylinder Intelligence   •   ${i + 1} / ${pages.count}`, 48, 806, { lineBreak: false });
  }
  doc.end();
  return complete;
}

module.exports = { csvCell, csv, pdf };
