import { lazy, Suspense, useState } from "react";
import { Activity, ArrowRight, CalendarDays, ClipboardList, RefreshCw, Wallet } from "lucide-react";
import { useResource } from "../../hooks/useResource";
import { ActionLink, Badge, Button, Card, DataTable, Empty, Metric, Notice, Select, Skeleton } from "../../ui/Kit";
import { branchColumns, dateTime, endpoint, fmt, optionsFor, periodLabel } from "./display";

const Trend = lazy(() => import("./Trend"));

export function Chart({ data, kind }) {
  return <Suspense fallback={<Skeleton label="Loading chart" />}><Trend data={data} kind={kind} /></Suspense>;
}

export function Comparisons({ metrics, comparison }) {
  const rows = metrics.filter(({ id }) => ["revenue", "bookings", "fulfillment", "cancellation"].includes(id))
    .map((item) => ({ ...item, ...(comparison.find((row) => row.id === item.id) ?? {}) }));
  return <DataTable rows={rows} label="Period comparison" columns={[
    { key: "name", title: "Metric" }, { key: "current", title: "Selected", render: (row) => fmt(row.current, row.unit) },
    { key: "prior", title: "Previous", render: (row) => fmt(row.prior, row.unit) },
    { key: "delta", title: "Change", render: (row) => row.delta == null ? "Unavailable" : row.unit === "percent" ? `${fmt(row.percentagePoints)} pp` : fmt(row.delta, row.unit) },
    { key: "change", title: "Relative", render: (row) => fmt(row.percentChange, "percent") },
  ]} />;
}

export function Overview({ selection }) {
  const [force, setForce] = useState(false);
  const resource = useResource(`${endpoint}/overview?${new URLSearchParams({ ...selection, ...(force ? { refresh: "1" } : {}) })}`);
  const data = resource.data;
  const values = new Map(data?.metrics.map((item) => [item.id, item]) ?? []);
  return <>
    <div className="intelligence-section-title"><div><h2>Executive overview</h2><p className="muted">{periodLabel(data?.period)}</p></div>
      <Button variant="secondary" onClick={() => { setForce(true); resource.refresh(); }}><RefreshCw size={16} /> Refresh metrics</Button></div>
    <Notice>{resource.error?.message}</Notice>
    {resource.loading && <Card><Skeleton label="Loading business metrics" /></Card>}
    {data && <>
      <div className="intelligence-metrics">{[["revenue", Wallet], ["bookings", ClipboardList], ["fulfillment", Activity], ["aging", CalendarDays]].map(([id, Icon]) => {
        const item = values.get(id);
        return <Metric key={id} icon={Icon} label={item.name} value={fmt(item.value, item.unit)} note={`${item.sampleSize ?? 0} recorded samples`} />;
      })}</div>
      <div className="dashboard-grid">
        <Card title="Paid revenue trend" description="Payment dates, with recorded legacy coverage."><Chart data={data.daily} kind="revenue" /></Card>
        <Card title="Booking trend" description="Bookings by creation date."><Chart data={data.daily} kind="bookings" /></Card>
      </div>
      <div className="dashboard-grid">
        <Card title="Period comparison" description={periodLabel(data.previousPeriod)}><Comparisons {...data} /></Card>
        <Card title="Operational performance"><dl className="info-list">
          {["assignment", "delivery", "p90Delivery", "outstanding", "periodRetention", "rating"].map((id) => {
            const item = values.get(id);
            return <div key={id}><dt>{item.name}</dt><dd>{fmt(item.value, item.unit)}</dd></div>;
          })}
        </dl></Card>
      </div>
      <Card title="Branch performance" description={`Calculated ${dateTime(data.calculatedAt)}. ${data.freshness === "cached" ? "Cached for up to 25 seconds." : "Current aggregate snapshot."}`}>
        <DataTable label="Branch performance" columns={branchColumns} rows={data.branches} empty="No recorded branch activity" />
      </Card>
      <Card title="Captain workload" description="Recorded completions and open assignments within the reporting period.">
        <DataTable label="Captain workload" rows={data.captains} empty="No applicable captain records" columns={[
          { key: "name", title: "Captain" }, { key: "open", title: "Open" }, { key: "completed", title: "Completed" },
          { key: "minutes", title: "Recorded delivery time", render: (row) => fmt(row.minutes, "minutes") },
          { key: "sampleSize", title: "Duration samples" },
        ]} />
      </Card>
    </>}
  </>;
}

export function ForecastResult({ data }) {
  if (data.status !== "available") return <Empty title="Insufficient demand history">{data.reason}</Empty>;
  const last = data.history.filter(({ value }) => value !== null).at(-1);
  const rows = [...data.history.slice(-56).map(({ date, value }) => ({ date, value })),
    ...data.points.map(({ date, predicted, lower, upper }) => ({ date, predicted, lower, upper }))];
  const join = last && rows.find(({ date }) => date === last.date);
  if (join) join.predicted = last.value;
  const validation = data.validation;
  return <div className="intelligence-answer-details">
    <div className="intelligence-forecast-heading"><Badge tone="info">Demand forecast</Badge><span className="muted">{data.trainingFrom} to {data.trainingThrough} · {data.trainingSize} complete days</span></div>
    <Chart kind="forecast" data={rows} />
    <dl className="intelligence-answer-metrics">{[
      ["Model", data.model], ["Held-out MAE", fmt(validation.mae)], ["Held-out RMSE", fmt(validation.rmse)],
      ["WAPE", fmt(validation.wape == null ? null : validation.wape * 100, "percent")], ["MASE", fmt(validation.mase)],
      ["Interval coverage", fmt(validation.intervalCoverage == null ? null : 100 * validation.intervalCoverage, "percent")],
    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <DataTable label="Forecast daily values" rows={data.points} pageSize={7} columns={[
      { key: "date", title: "Date" }, { key: "predicted", title: "Predicted cylinders", render: (point) => fmt(point.predicted) },
      { key: "interval", title: "Prediction interval", render: (point) => point.lower === null ? "Unavailable" : `${fmt(point.lower)}–${fmt(point.upper)}` },
    ]} />
    <details><summary>Model and coverage notes</summary><p>{data.methodology}. {data.intervals || "Prediction intervals are unavailable."}</p>
      <ul>{data.warnings.map((item) => <li key={item}>{item}</li>)}</ul></details>
  </div>;
}

export function Forecast({ selection }) {
  const [horizon, setHorizon] = useState("7");
  const resource = useResource(`${endpoint}/forecast?${new URLSearchParams({ ...selection, horizon })}`);
  return <Card title="Booked demand forecast" description="Historical bookings and predicted cylinder demand." action={<Select label="Forecast horizon" value={horizon}
    onChange={(event) => setHorizon(event.target.value)} options={optionsFor([["7", "7 days"], ["14", "14 days"], ["30", "30 days"]])} />}>
    {resource.loading && <Skeleton label="Calculating forecast" />}<Notice>{resource.error?.message}</Notice>
    {resource.data && <ForecastResult data={resource.data} />}
  </Card>;
}

export function AnomalyTable({ rows }) {
  return <DataTable label="Flagged dates" rows={rows} empty="No deviations met the detection threshold" columns={[
    { key: "date", title: "Date" }, { key: "name", title: "Metric" },
    { key: "severity", title: "Severity", render: (row) => <Badge tone={row.severity === "high" ? "danger" : "warning"}>{row.severity}</Badge> },
    { key: "observed", title: "Observed", render: (row) => fmt(row.observed, row.unit) },
    { key: "expected", title: "Expected range", render: (row) => `${fmt(row.lower, row.unit)} to ${fmt(row.upper, row.unit)}` },
    { key: "method", title: "Baseline", render: (row) => `${row.sampleSize} observations · ${row.method}` },
  ]} />;
}

export function Anomalies({ selection }) {
  const [metric, setMetric] = useState("bookings");
  const [severity, setSeverity] = useState("");
  const resource = useResource(`${endpoint}/anomalies?${new URLSearchParams({ ...selection, metric })}`);
  const rows = resource.data?.history.map((row) => ({ ...row, bookings: row.value, rate: row.value >= 10 ? row.cancelled / row.value * 100 : null }));
  return <>
    <Card title="Operational anomalies" description="Flags compare complete days with an earlier baseline and identify dates to review.">
      <div className="filter-bar"><Select label="Anomaly metric" value={metric} onChange={(event) => setMetric(event.target.value)}
        options={optionsFor([["bookings", "Daily bookings"], ["revenue", "Paid revenue"], ["cancellation", "Cancellation rate"]])} />
      <Select label="Severity filter" value={severity} onChange={(event) => setSeverity(event.target.value)}
        options={optionsFor([["", "All severities"], ["high", "High"], ["review", "Review"]])} /></div>
      {resource.loading && <Skeleton label="Loading anomaly evidence" />}<Notice>{resource.error?.message}</Notice>
      {rows && <Chart data={rows} kind={metric} />}
    </Card>
    {resource.data && <Card title="Flagged dates" description={periodLabel(resource.data.period)}>
      {resource.data.status === "insufficient" ? <Empty title="Insufficient anomaly history">The selected dates lack a comparable baseline.</Empty>
        : <AnomalyTable rows={resource.data.anomalies.filter((item) => !severity || item.severity === severity)} />}
    </Card>}
  </>;
}

export function Recommendations({ rows = [] }) {
  if (!rows.length) return null;
  return <div className="intelligence-recommendations"><h3>Recommended actions</h3>{rows.map((item) => <article key={item.action}>
    <div><strong>{item.action}</strong><p className="muted">{item.benefit}</p></div>
    <ActionLink variant="text" to={item.href} aria-label={`Open records for ${item.objective}`}><ArrowRight size={16} /></ActionLink>
  </article>)}</div>;
}
