import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3 } from "lucide-react";
import { Card, Empty } from "../../ui/Kit";
import { formatMoney } from "../../domain/orders";

const axes = { fontSize: 11, fill: "var(--muted)" };
const tip = { border: "1px solid var(--border)", backgroundColor: "var(--surface)", color: "var(--text)", borderRadius: "0.75rem" };

function Trend({ data, field, color, currency = false }) {
  if (!data.length) return <Empty title="No records in this range" icon={BarChart3} />;
  return <div className="chart-frame" role="img" aria-label={`Monthly ${field}: ${data.map((item) => `${item.label} ${currency ? formatMoney(item[field]) : item[field]}`).join(", ")}`}>
    <ResponsiveContainer width="100%" height={235} minWidth={0}>
      <AreaChart data={data} margin={{ top: 13, right: 14, bottom: 0, left: 6 }}>
        <defs><linearGradient id={`fill-${field}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.24} /><stop offset="100%" stopColor={color} stopOpacity={0.02} /></linearGradient></defs>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
        <XAxis dataKey="label" tick={axes} tickLine={false} axisLine={false} minTickGap={12} />
        <YAxis width={currency ? 58 : 34} tick={axes} tickLine={false} axisLine={false} allowDecimals={currency} tickFormatter={currency ? (value) => new Intl.NumberFormat("en-IN", { notation: "compact" }).format(value) : undefined} />
        <Tooltip contentStyle={tip} itemStyle={{ color: "var(--text)" }} formatter={(value) => [currency ? formatMoney(value) : value, currency ? "Paid revenue" : "Bookings"]} />
        <Area type="monotone" dataKey={field} stroke={color} fill={`url(#fill-${field})`} strokeWidth={2.5} dot={data.length === 1} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </div>;
}

export default function Charts({ metrics }) {
  const { distribution, branches, trend } = metrics;
  return <>
    <div className="dashboard-grid admin-chart-grid">
      <Card title="Revenue trend" description="Captured payments by month"><Trend data={trend} field="revenue" color="#059669" currency /></Card>
      <Card title="Order trend" description="Bookings created each month"><Trend data={trend} field="orders" color="#3b82f6" /></Card>
      <Card title="Order status" description="Current status of bookings in this range">
        {distribution.length ? <div className="distribution">
          <div className="donut" role="img" aria-label={distribution.map(({ label, value }) => `${label} ${value}`).join(", ")}>
            <ResponsiveContainer width="100%" height={205} minWidth={0}><PieChart><Pie data={distribution} dataKey="value" nameKey="label" innerRadius="55%" outerRadius="80%" stroke="var(--surface)" paddingAngle={2} isAnimationActive={false}>{distribution.map(({ status, chart }) => <Cell key={status} fill={chart} />)}</Pie><Tooltip contentStyle={tip} itemStyle={{ color: "var(--text)" }} /></PieChart></ResponsiveContainer>
          </div><ul className="chart-legend">{distribution.map(({ status, label, chart, value }) => <li key={status}><span style={{ backgroundColor: chart }} />{label}<strong>{value}</strong></li>)}</ul>
        </div> : <Empty title="No orders in this range" icon={BarChart3} />}
      </Card>
      <Card title="Delivery performance" description="Bookings and completed deliveries by highest-volume branch">
        {branches.length ? <div className="chart-frame" role="img" aria-label={branches.slice(0, 6).map((branch) => `${branch.name}: ${branch.delivered} delivered of ${branch.orders} bookings`).join(", ")}>
          <ResponsiveContainer width="100%" height={220} minWidth={0}>
            <BarChart layout="vertical" data={branches.slice(0, 6)} margin={{ top: 12, right: 10, bottom: 0, left: 0 }}>
              <XAxis type="number" tick={axes} tickLine={false} axisLine={false} allowDecimals={false} />
              <YAxis dataKey="name" type="category" width={100} tick={axes} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={tip} itemStyle={{ color: "var(--text)" }} />
              <Bar dataKey="orders" name="Booked" fill="#94a3b8" radius={[0, 4, 4, 0]} isAnimationActive={false} />
              <Bar dataKey="delivered" name="Delivered" fill="#059669" radius={[0, 4, 4, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div> : <Empty title="No branch records in this range" icon={BarChart3} />}
      </Card>
    </div>
  </>;
}
