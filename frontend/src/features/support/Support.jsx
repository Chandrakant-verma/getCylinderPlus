import { useState } from "react";
import { CircleHelp, MessageSquarePlus, Send } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { formatInstant } from "../../domain/delivery";
import { orderId } from "../../domain/orders";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { useResource } from "../../hooks/useResource";
import { Badge, Button, Card, DataTable, Empty, Field, Notice, PageHeader, Select, Skeleton } from "../../ui/Kit";
import "./support.css";

const categories = { delivery: "Delivery issue", payment: "Payment issue", cancellation: "Cancellation issue", account: "Account issue", quality: "Cylinder quality concern", other: "Other request" };
const statuses = { open: "Open", in_progress: "In progress", awaiting_customer: "Awaiting customer response", resolved: "Resolved", closed: "Closed" };
const allowed = { open: ["open", "in_progress", "awaiting_customer", "resolved"], in_progress: ["in_progress", "awaiting_customer", "resolved"],
  awaiting_customer: ["awaiting_customer", "in_progress", "resolved"], resolved: ["resolved", "in_progress", "closed"], closed: [] };
const choices = (labels) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const valid = (id) => typeof id === "string" && /^[a-f0-9]{24}$/iu.test(id);

function NewTicket({ endpoint, selectedOrder, saved, cancel }) {
  const orders = useResource("/users/orders/page?pageSize=25");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const records = orders.data?.records ?? [];
  const unknown = selectedOrder && !records.some(({ _id }) => _id === selectedOrder);
  async function submit(event) {
    event.preventDefault();
    const { orderId, ...fields } = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const row = await api(endpoint, { method: "POST", body: { ...fields, requestId, ...(orderId ? { orderId } : {}) } });
      saved(row.id);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <Card title="Create a support ticket" description="Review your request before submitting. Keep verification codes and payment credentials out of the description.">
    <form className="form-stack" onSubmit={submit}>
      <Select label="Issue category" name="category" options={choices(categories)} required />
      <Select label="Related order (optional)" name="orderId" defaultValue={selectedOrder ?? ""} options={[
        { value: "", label: "No related order" }, ...(unknown ? [{ value: selectedOrder, label: `Order #${selectedOrder.slice(-7).toUpperCase()}` }] : []),
        ...records.map((order) => ({ value: order._id, label: `Order ${orderId(order)}` })),
      ]} />
      <Field label="Subject" name="subject" required minLength={4} maxLength={100} />
      <Field label="Issue description">{(props) => <textarea {...props} name="description" required minLength={8} maxLength={2000} rows={5} />}</Field>
      <Notice>{error}</Notice>
      <div className="actions"><Button type="submit" busy={busy}>Submit support ticket</Button><Button variant="secondary" onClick={cancel}>Back to tickets</Button></div>
    </form>
  </Card>;
}

function Thread({ endpoint, id, admin, refresh }) {
  const current = useResource(`${endpoint}/${id}`, { interval: 15000 });
  const ticket = current.data;
  const [state, setState] = useState({});
  const [replay, setReplay] = useState(null);
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const closing = event.nativeEvent.submitter?.value === "close";
    const fields = closing ? { status: "closed" } : Object.fromEntries(new FormData(form));
    const key = JSON.stringify(fields);
    const requestId = replay?.key === key ? replay.requestId : crypto.randomUUID();
    setReplay({ key, requestId });
    setState({ busy: true });
    try {
      await api(`${endpoint}/${id}/replies`, { method: "POST", body: { ...fields, requestId } });
      setReplay(null);
      setState({});
      form.reset();
      current.refresh();
      refresh();
    } catch (error) { setState({ error: error.message }); }
  }
  const defaultStatus = ticket?.status === "open" ? "awaiting_customer" : ticket?.status;
  return <Card title={ticket ? `${ticket.reference} · ${ticket.subject}` : "Support ticket"}
    action={ticket && <Badge tone={ticket.status === "resolved" ? "success" : "neutral"}>{statuses[ticket.status]}</Badge>}>
    <Notice>{current.error?.message}</Notice>
    {current.loading && <Skeleton label="Loading ticket conversation" />}
    {ticket && <div className="support-detail">
      <p className="muted">{categories[ticket.category]} · {ticket.priority === "high" ? "High priority" : "Normal priority"}{ticket.order ? ` · Order #${ticket.order.slice(-7).toUpperCase()}` : ""}</p>
      <div className="support-thread" role="log" aria-label="Ticket replies">
        <article><div><strong>Customer request</strong><time dateTime={ticket.createdAt}>{formatInstant(ticket.createdAt)}</time></div><p>{ticket.description}</p></article>
        {ticket.entries.map((entry) => <article key={`${entry.role}:${entry._id}`} data-staff={entry.role === "admin"}>
          <div><strong>{entry.role === "admin" ? "Support team" : "Customer"}</strong><time dateTime={entry.at}>{formatInstant(entry.at)}</time></div>
          {entry.text && <p>{entry.text}</p>}<small>{statuses[entry.status]}</small>
        </article>)}
      </div>
      {ticket.status !== "closed" && <form className="form-stack" onSubmit={submit}>
        <Field label="Reply">{(props) => <textarea {...props} name="message" maxLength={1600} rows={3} />}</Field>
        {admin && <div className="filter-bar">
          <Select key={ticket.status} name="status" label="Ticket status" defaultValue={defaultStatus} options={allowed[ticket.status].map((value) => ({ value, label: statuses[value] }))} />
          <Select key={ticket.priority} name="priority" label="Priority" defaultValue={ticket.priority} options={choices({ normal: "Normal", high: "High" })} />
        </div>}
        <Notice>{state.error}</Notice>
        <div className="actions"><Button type="submit" busy={state.busy}><Send size={16} /> Send reply</Button>
          {!admin && ticket.status === "resolved" && <Button type="submit" value="close" variant="secondary" disabled={state.busy}>Close ticket</Button>}</div>
      </form>}
    </div>}
  </Card>;
}

export default function Support({ admin = false }) {
  const endpoint = admin ? "/admins/support" : "/users/support";
  const [params, setParams] = useSearchParams();
  const selected = valid(params.get("ticket")) ? params.get("ticket") : null;
  const selectedOrder = valid(params.get("order")) ? params.get("order") : null;
  const creating = !admin && params.get("create") === "1";
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search);
  const history = useResource(`${endpoint}?${new URLSearchParams({ page, ...(status ? { status } : {}), ...(query ? { search: query } : {}) })}`, { interval: 15000 });
  return <>
    <PageHeader title={admin ? "Customer support" : "Support tickets"} description={admin ? "Review and respond to tickets for your authorized branches." : "Contact the support team and follow your requests."}>
      {!admin && !creating && <Button onClick={() => setParams({ create: "1" })}><MessageSquarePlus size={17} /> New support ticket</Button>}
    </PageHeader>
    {creating && <NewTicket endpoint={endpoint} selectedOrder={selectedOrder} cancel={() => setParams({})}
      saved={(id) => { setParams({ ticket: id }); history.refresh(); }} />}
    {selected && <Thread key={selected} endpoint={endpoint} id={selected} admin={admin} refresh={history.refresh} />}
    <Card title={admin ? "Ticket queue" : "Your tickets"}>
      <div className="filter-bar">
        <Field label="Search ticket subjects" type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <Select label="Filter ticket status" value={status} options={[{ value: "", label: "All statuses" }, ...choices(statuses)]}
          onChange={(event) => { setStatus(event.target.value); setPage(1); }} />
      </div>
      <Notice>{history.error?.message}</Notice>
      {history.loading ? <Skeleton label="Loading support tickets" /> : history.data?.tickets.length ? <DataTable label="Support tickets" rows={history.data.tickets} pageSize={15} columns={[
        { key: "subject", title: "Ticket", render: (row) => <div className="support-ticket-cell">
          <Button variant="text" aria-label={`View ${row.reference}`} onClick={() => setParams({ ticket: row.id })}>{row.subject}</Button>
          <small className="muted">{row.reference}</small>
        </div> },
        { key: "category", title: "Category", render: (row) => categories[row.category] },
        { key: "status", title: "Status", render: (row) => <Badge tone={row.status === "resolved" ? "success" : "neutral"}>{statuses[row.status]}</Badge> },
        { key: "updatedAt", title: "Updated", render: (row) => formatInstant(row.updatedAt) },
      ]} /> : <Empty icon={CircleHelp} title="No matching support tickets" />}
      {(page > 1 || history.data?.hasMore) && <div className="actions card-actions">
        <Button variant="text" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous tickets</Button>
        <Button variant="text" disabled={!history.data?.hasMore} onClick={() => setPage(page + 1)}>Next tickets</Button>
      </div>}
    </Card>
  </>;
}
