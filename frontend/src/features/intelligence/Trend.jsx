import { useId } from "react";
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Empty } from "../../ui/Kit";
import { fmt } from "./display";

const color = "var(--accent)";
const estimate = "var(--info)";

export default function Trend({ data, kind }) {
  const gradient = useId().replaceAll(":", "");
  const forecast = kind === "forecast";
  const money = kind === "revenue";
  const rows = data.map((row) => ({
    ...row, revenue: row.revenuePaise == null ? null : row.revenuePaise / 100,
    band: row.lower != null && row.upper != null ? [row.lower, row.upper] : null,
  }));
  const main = forecast || kind === "demand" ? "value" : money ? "revenue" : kind === "cancellation" ? "rate" : "bookings";
  if (!rows.some((row) => row[main] != null || row.predicted != null)) return <Empty title="No recorded trend for this period" />;
  return <div className="intelligence-chart" role="img" aria-label={forecast ? "Recorded demand and forecast with available prediction intervals" : `${kind} history over time`}>
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <ComposedChart data={rows} margin={{ top: 12, right: 14, bottom: 5, left: 0 }}>
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.22} /><stop offset="100%" stopColor={color} stopOpacity={0.025} /></linearGradient></defs>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
        <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={28} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(value) => String(value).slice(5) || value} />
        <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 11 }} width={money ? 62 : 38} domain={[0, kind === "cancellation" ? 100 : "auto"]} />
        <Tooltip formatter={(value) => Array.isArray(value) ? value.map((part) => fmt(part)).join("–") : money ? fmt(value * 100, "paise") : fmt(value)}
          contentStyle={{ background: "var(--surface)", color: "var(--text)", borderColor: "var(--border)", borderRadius: 10 }} labelStyle={{ color: "var(--text)" }} />
        {forecast && <Legend />}
        {forecast && rows.some(({ band }) => band) && <Area dataKey="band" name="Prediction interval" stroke="none" fill={estimate} fillOpacity={0.14} isAnimationActive={false} />}
        <Area dataKey={main} stroke={color} fill={`url(#${gradient})`} strokeWidth={2} name={money ? "Paid revenue" : kind === "cancellation" ? "Cancellation rate" : "Recorded bookings"} isAnimationActive={false} />
        {forecast && <Line dataKey="predicted" name="Forecast" stroke={estimate} strokeWidth={2.4} strokeDasharray="5 4" isAnimationActive={false} dot={false} />}
      </ComposedChart>
    </ResponsiveContainer>
  </div>;
}
