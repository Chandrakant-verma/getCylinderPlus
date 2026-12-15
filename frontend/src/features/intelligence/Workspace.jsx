import { useState } from "react";
import { Activity, BarChart3, ClipboardList, FileChartColumn, GitCompareArrows, Layers3, Sparkles, TrendingUp, Wallet } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useResource } from "../../hooks/useResource";
import { ActionLink, Card, DataTable, Field, Notice, PageHeader, Select } from "../../ui/Kit";
import Assistant from "../assistant/Assistant";
import SavedRuns from "./SavedRuns";
import { Anomalies, AnomalyTable, Chart, Comparisons, Forecast, ForecastResult, Overview, Recommendations } from "./Panels";
import { branchColumns, dateTime, endpoint, fmt, optionsFor } from "./display";
import "./workspace.css";

const sections = [
  ["overview", "Executive overview", Layers3], ["ask", "Ask AI", Sparkles], ["insights", "Insights", Activity],
  ["forecast", "Forecasting", TrendingUp], ["anomalies", "Anomalies", GitCompareArrows], ["reports", "Reports", FileChartColumn],
];
const dates = optionsFor([
  ["last30", "Last 30 complete days"], ["last7", "Last 7 complete days"], ["today", "Today"], ["yesterday", "Yesterday"],
  ["thisWeek", "This week"], ["previousWeek", "Previous week"], ["thisMonth", "This month"], ["previousMonth", "Previous month"], ["custom", "Custom dates"],
]);

function AnswerDetails({ result }) {
  return <div className="intelligence-answer-details">
    {result.keyFindings?.length > 0 && <ul>{result.keyFindings.map((item, index) => <li key={index}>{item}</li>)}</ul>}
    {result.metrics?.length > 0 && <dl className="intelligence-answer-metrics">{result.metrics.slice(0, 12).map((item) =>
      <div key={`${item.id}:${item.evidenceId}`}><dt>{item.name}</dt><dd>{fmt(item.value, item.unit)}</dd><small>{item.coverage}</small></div>)}</dl>}
    {result.comparison?.some(({ id }) => ["revenue", "bookings", "fulfillment", "cancellation"].includes(id)) &&
      <details><summary>Compare periods</summary><Comparisons metrics={result.metrics} comparison={result.comparison} /></details>}
    {result.branches?.length > 0 && <DataTable label="Branch evidence" columns={branchColumns} rows={result.branches} />}
    {result.reasons?.length > 0 && <ul>{result.reasons.map(({ reason, count }) => <li key={reason}>{reason.replaceAll("_", " ")} · {count}</li>)}</ul>}
    {result.captains?.length > 0 && <DataTable label="Captain workload" rows={result.captains} columns={[
      { key: "label", title: "Captain" }, { key: "open", title: "Open" }, { key: "completed", title: "Completed" },
      { key: "minutes", title: "Recorded average", render: (row) => fmt(row.minutes, "minutes") },
    ]} />}
    {result.charts?.map((chart) => <Chart key={chart.id} kind={chart.kind} data={chart.data} />)}
    {result.forecast && <ForecastResult data={result.forecast} />}
    {result.inventoryMoves?.length > 0 && <DataTable label="Inventory movement evidence" rows={result.inventoryMoves} columns={[
      { key: "at", title: "Recorded", render: (row) => dateTime(row.at) }, { key: "type", title: "Movement" }, { key: "quantity", title: "Quantity" },
    ]} />}
    {result.anomalies?.length > 0 && <AnomalyTable rows={result.anomalies} />}
    <Recommendations rows={result.recommendations} />
    {result.limitations?.length > 0 && <details><summary>Limitations</summary><ul>{result.limitations.map((item) => <li key={item}>{item}</li>)}</ul></details>}
    {result.commentary && <small className="muted">{result.commentary} · {dateTime(result.generatedAt)}</small>}
  </div>;
}

function Copilot({ selection }) {
  return <Assistant config={{
    endpoint: `${endpoint}/conversations`, title: "Business Copilot", welcome: "What would you like to investigate?", threadTitle: "Business conversation",
    description: "Ask about metrics, trends, and published business guidance.", help: "Answers cite the reporting period and supporting evidence.",
    privacy: "Keep private account information out of chat.",
    starter: [["How much paid revenue did we collect?", "Payments and reporting period", Wallet],
      ["How do branch fulfillment rates compare?", "Authorized branch metrics", ClipboardList],
      ["Forecast booked demand for the next seven days.", "Historical demand and model validation", TrendingUp]],
    actionPath: /^\/admins\/(?:analyze|ordersList|branches|inventory|audit)(?:\?view=(?:forecast|reports))?$/u,
    messageFields: { selection }, Detail: AnswerDetails,
  }} />;
}

export default function Workspace() {
  const [params, setParams] = useSearchParams();
  const active = sections.some(([id]) => params.get("view") === id) ? params.get("view") : "overview";
  const [preset, setPreset] = useState("last30");
  const [branch, setBranch] = useState("");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const options = useResource(`${endpoint}/options`);
  const valid = preset !== "custom" || Boolean(from && through && from <= through);
  const selection = { preset, ...(branch ? { branch } : {}), ...(preset === "custom" ? { from, through } : {}) };

  return <section className="intelligence-workspace" aria-label="getCylinder Intelligence">
    <PageHeader title="getCylinder Intelligence" description="Review business performance, investigate changes, and plan delivery demand.">
      <ActionLink variant="secondary" to="/admins/knowledge"><BarChart3 size={17} /> Knowledge catalog</ActionLink>
    </PageHeader>
    <nav aria-label="Intelligence sections" className="intelligence-tabs">{sections.map(([id, name, Icon]) =>
      <button type="button" key={id} aria-current={active === id ? "page" : undefined} onClick={() => setParams({ view: id })}>
        <Icon size={17} aria-hidden="true" /> {name}</button>)}</nav>
    <Card className="intelligence-filters">
      <Select label="Reporting period" value={preset} onChange={(event) => setPreset(event.target.value)} options={dates} />
      <Select label="Branch scope" value={branch} onChange={(event) => setBranch(event.target.value)}
        options={optionsFor([["", "All authorized branches"], ...(options.data?.branches ?? []).map(({ id, name }) => [id, name])])} />
      {preset === "custom" && <><Field label="Start date" type="date" max={through || undefined} value={from} onChange={(event) => setFrom(event.target.value)} />
        <Field label="End date" type="date" min={from || undefined} value={through} onChange={(event) => setThrough(event.target.value)} /></>}
    </Card>
    <Notice>{options.error?.message}</Notice>
    {!valid && <Notice tone="info">Choose both dates for a custom period.</Notice>}
    {valid && <>
      {active === "overview" && <Overview key={JSON.stringify(selection)} selection={selection} />}
      {active === "ask" && <Copilot selection={selection} />}
      {active === "insights" && <SavedRuns key="insights" kind="insights" selection={selection} options={options.data} />}
      {active === "forecast" && <Forecast selection={selection} />}
      {active === "anomalies" && <Anomalies selection={selection} />}
      {active === "reports" && <SavedRuns key="reports" kind="reports" selection={selection} options={options.data} />}
    </>}
  </section>;
}
