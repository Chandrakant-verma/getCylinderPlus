import { useEffect, useRef, useState } from "react";
import { ArrowRight, CircleHelp, Clock3, Copy, History, MessageCircle, Package, Plus, Send, Sparkles, Square, ThumbsDown, ThumbsUp } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { useResource } from "../../hooks/useResource";
import { ActionLink, Button, Dialog, Field, IconButton, Notice, Skeleton } from "../../ui/Kit";
import "./assistant.css";

const customerEndpoint = "/users/assistant/conversations";
const starter = [
  ["Where is my cylinder?", "Delivery status and arrival estimate", Package],
  ["What is the current cylinder price?", "Latest published refill price", CircleHelp],
  ["When can I pay for an order?", "Checkout and payment guidance", MessageCircle],
];
const localTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const customerAction = /^\/users\/(?:(?:home|track-order|orders|payment|notifications|profile)(?:\?order=[a-f0-9]{24})?|support\?create=1)$/i;
const official = new Set(["https://www.pmuy.gov.in/Safety_Pledge.aspx", "https://www.pmuy.gov.in/docs/Consumer_Guidance.pdf"]);

function AnswerText({ children }) {
  return <div className="assistant-answer">{children.split(/\n{2,}/u).map((paragraph, index) =>
    <p key={index}>{paragraph.split(/(\[\d+\])/u).map((part, item) =>
      /^\[\d+\]$/u.test(part) ? <sup key={item}>{part}</sup> : part)}</p>)}</div>;
}

function Sources({ citations, actionPath }) {
  if (!citations.length) return null;
  return <details className="assistant-sources" open={citations.some((item) => item.reviewedOn)}>
    <summary>Sources <span>{citations.length}</span></summary>
    <ol>{citations.map((item) => {
      const label = item.title;
      return <li key={item.id}>
        {official.has(item.href) ? <a href={item.href} target="_blank" rel="noreferrer">{label}</a>
          : actionPath.test(item.href) || item.href === "/" ? <Link to={item.href}>{label}</Link> : <strong>{label}</strong>}
        <span>{[item.section, item.source, item.version ? `v${item.version}` : null, item.reference,
          item.timestamp ? localTime.format(new Date(item.timestamp)) : null,
          item.lastUpdated && item.lastUpdated !== item.timestamp ? `Updated ${localTime.format(new Date(item.lastUpdated))}` : null, item.reviewedOn && `Reviewed ${item.reviewedOn}`].filter(Boolean).join(" · ")}</span>
      </li>;
    })}</ol>
  </details>;
}

function Reply({ turn, onRetry, onFeedback, onFollowUp, announce, config, actionPath }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(turn.result.answer);
      setCopied(true);
      announce("Response copied");
    } catch { announce("Copy is unavailable in this browser"); }
  }
  const { result } = turn;
  return <div className="assistant-entry assistant-entry--reply">
    <span className="assistant-avatar" aria-hidden="true"><Sparkles size={16} /></span>
    <div className="assistant-bubble">
      <strong className="assistant-byline">{config.title || "Delivery assistant"}</strong>
      {turn.status === "pending" && <p className="assistant-generating" role="status"><span /><span /><span /> Looking up an answer</p>}
      {result?.answer && <AnswerText>{result.answer}</AnswerText>}
      {!result?.answer && turn.status === "failed" && <p>{turn.error || "The response was interrupted."}</p>}
      {turn.status === "stopped" && <p>Response stopped.</p>}
      {["failed", "stopped"].includes(turn.status) && <div className="assistant-actions"><Button variant="secondary" onClick={() => onRetry(turn)}>Retry response</Button>
        {!config.endpoint && turn.status === "failed" && <ActionLink variant="text" to="/users/support?create=1">Create support ticket</ActionLink>}</div>}
      {turn.status === "completed" && result && <>
        <Sources citations={result.citations ?? []} actionPath={actionPath} />
        {config.Detail && <config.Detail result={result} />}
        {result.actions?.length > 0 && <div className="assistant-actions">{result.actions.filter(({ href }) => actionPath.test(href)).map(({ href, label }) =>
          <ActionLink variant="secondary" key={href} to={href}>{label} <ArrowRight size={15} aria-hidden="true" /></ActionLink>)}</div>}
        <div className="assistant-tools">
          <IconButton label={copied ? "Response copied" : "Copy response"} onClick={copy}><Copy size={16} /></IconButton>
          <IconButton label="Helpful response" aria-pressed={turn.feedback === "up"} onClick={() => onFeedback(turn, "up")}><ThumbsUp size={16} /></IconButton>
          <IconButton label="Unhelpful response" aria-pressed={turn.feedback === "down"} onClick={() => onFeedback(turn, "down")}><ThumbsDown size={16} /></IconButton>
        </div>
        {result.followUps?.length > 0 && <div className="assistant-followups">{result.followUps.map((question) =>
          <Button variant="secondary" key={question} onClick={() => onFollowUp(question)}>{question}</Button>)}</div>}
      </>}
    </div>
  </div>;
}

function Conversations({ page, setPage, list, selected, open, create, busy }) {
  return <div className="assistant-history-inner">
    <Button onClick={create} busy={busy}><Plus size={17} aria-hidden="true" /> New conversation</Button>
    <div className="assistant-history-list">
      {list.loading && <Skeleton label="Loading conversations" lines={2} />}
      <Notice>{list.error?.message}</Notice>
      {list.data?.conversations.length === 0 && <p className="muted">Your saved conversations will appear here.</p>}
      {list.data?.conversations.map((row) => <button type="button" className="assistant-history-link" aria-current={selected === row.id ? "page" : undefined}
        key={row.id} onClick={() => open(row.id)}><MessageCircle size={16} aria-hidden="true" /><span>{row.title}</span></button>)}
    </div>
    {(page > 1 || list.data?.hasMore) && <div className="assistant-actions">
      <Button variant="text" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <Button variant="text" disabled={!list.data?.hasMore} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
  </div>;
}

export default function Assistant({ config = {} }) {
  const endpoint = config.endpoint || customerEndpoint;
  const actionPath = config.actionPath || customerAction;
  const questions = config.starter || starter;
  const [params, setParams] = useSearchParams();
  const selected = params.get("chat");
  const [page, setPage] = useState(1);
  const [drawer, setDrawer] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [draft, setDraft] = useState("");
  const [failure, setFailure] = useState("");
  const [announcement, announce] = useState("");
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [operation, setOperation] = useState(null);
  const [resolved, setResolved] = useState(null);
  const composer = useRef(null);
  const bottom = useRef(null);
  const busyRef = useRef(false);
  const replay = useRef(null);
  const list = useResource(`${endpoint}?page=${page}`);
  const conversation = useResource(selected ? `${endpoint}/${selected}` : null);
  const localTurn = operation?.chat === selected ? operation.turn : resolved?.chat === selected ? resolved.turn : null;
  const serverTurns = conversation.data?.turns ?? [];
  const serverTurn = localTurn && serverTurns.find(({ id }) => id === localTurn.id);
  const turns = localTurn ? serverTurn
    ? serverTurns.map((turn) => turn.id === localTurn.id && ((turn.status === "pending" && localTurn.status !== "pending") || (operation?.chat === selected && ["failed", "stopped"].includes(turn.status))) ? localTurn : turn)
    : [...serverTurns, localTurn] : serverTurns;
  const pending = turns.find((turn) => turn.status === "pending");
  const persistedPending = serverTurns.find((turn) => turn.status === "pending");
  const latest = turns.at(-1);
  const scrollStamp = `${selected}:${latest?.id}:${latest?.status}`;
  const refreshConversation = conversation.refresh;

  const pendingId = pending?.id;

  useEffect(() => {
    if (!pendingId) return undefined;
    const timer = window.setInterval(refreshConversation, 1250);
    return () => window.clearInterval(timer);
  }, [pendingId, refreshConversation]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [scrollStamp]);

  function open(id) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (id) next.set("chat", id);
      else next.delete("chat");
      return next;
    });
    setDraft("");
    setDrawer(false);
    setDialog(null);
    setFailure("");
    setResolved(null);
  }

  async function create() {
    const row = await api(endpoint, { method: "POST" });
    open(row.id);
    setPage(1);
    list.refresh();
    return row.id;
  }

  async function newConversation() {
    if (busyRef.current) return;
    busyRef.current = true;
    setCreating(true);
    try { await create(); composer.current?.focus(); }
    catch (error) { setFailure(error.message); }
    finally { setCreating(false); busyRef.current = false; }
  }

  async function send(value, retry) {
    const input = value.trim();
    if (!input || busyRef.current || pending) return;
    busyRef.current = true;
    setFailure("");
    setResolved(null);
    let chat = selected;
    const id = retry?.id || (replay.current?.chat === chat && replay.current.input === input ? replay.current.id : crypto.randomUUID());
    try {
      if (!chat) chat = await create();
      if (!retry) replay.current = { chat, id, input };
      setOperation({ chat, turn: { id, input, status: "pending" } });
      setDraft("");
      const path = `${endpoint}/${chat}/messages`;
      const turn = await api(retry ? `${path}/${id}/retry` : path, { method: "POST", ...(retry ? {} : { body: { input, requestId: id, ...config.messageFields } }) });
      if (!retry) replay.current = null;
      setResolved(turn.status === "pending" ? null : { chat, turn });
    } catch (error) {
      if (!retry) setDraft(input);
      setFailure(error.message);
    } finally {
      setOperation(null);
      conversation.refresh();
      list.refresh();
      busyRef.current = false;
    }
  }

  async function stop() {
    if (!persistedPending) return;
    try {
      const turn = await api(`${endpoint}/${selected}/messages/${persistedPending.id}/stop`, { method: "POST" });
      setResolved({ chat: selected, turn });
      conversation.refresh();
    } catch (error) { setFailure(error.message); }
  }

  async function feedback(turn, value) {
    try {
      await api(`${endpoint}/${selected}/messages/${turn.id}/feedback`, { method: "PATCH", body: { value } });
      conversation.refresh();
      announce("Feedback saved");
    } catch (error) { setFailure(error.message); }
  }

  async function change(event) {
    event.preventDefault();
    const title = new FormData(event.currentTarget).get("title");
    setSaving(true);
    setFailure("");
    try {
      await api(`${endpoint}/${selected}`, dialog === "delete" ? { method: "DELETE" } : { method: "PATCH", body: { title } });
      if (dialog === "delete") open(null);
      setDialog(null);
      conversation.refresh();
      list.refresh();
    } catch (error) { setFailure(error.message); }
    finally { setSaving(false); }
  }

  function followUp(question) { setDraft(question); composer.current?.focus(); }
  const historyProps = { page, setPage, list, selected, open, create: newConversation, busy: creating || Boolean(operation) };

  return <section className="assistant-page" aria-label={config.title || "Delivery assistant"}>
    <header className="assistant-heading"><span className="assistant-mark"><Sparkles size={26} aria-hidden="true" /></span>
      <div>{config.title ? <h2>{config.title}</h2> : <h1>Delivery assistant</h1>}<p className="muted">{config.description || "Help with bookings, deliveries and payments."}</p></div>
      <Button className="assistant-history-toggle" variant="secondary" onClick={() => setDrawer(true)}><History size={17} aria-hidden="true" /> History</Button>
    </header>
    <div className="assistant-workspace">
      <aside className="assistant-history" aria-label="Chat history"><h2>Conversations</h2><Conversations {...historyProps} /></aside>
      <div className="assistant-thread">
        <header className="assistant-thread-heading">
          <h2>{conversation.data?.title || config.threadTitle || "Chat with support"}</h2>
          {conversation.data && <div className="assistant-tools">
            <Button variant="text" onClick={() => { setFailure(""); setDialog("rename"); }}>Rename</Button>
            <Button variant="text" onClick={() => { setFailure(""); setDialog("delete"); }}>Delete</Button>
          </div>}
        </header>
        <div className="assistant-messages" role="log" aria-label="Conversation messages">
          {conversation.loading && !turns.length && <Skeleton label="Loading messages" />}
          {!conversation.loading && !conversation.error && !turns.length && <div className="assistant-start">
            <span className="assistant-mark"><Sparkles size={26} aria-hidden="true" /></span>
            <h2>{config.welcome || "How can I help?"}</h2><p className="muted">{config.help || "Ask in English, हिंदी or Hinglish."}</p>
            <div className="assistant-starters">{questions.map(([question, detail, Icon]) =>
              <button type="button" key={question} onClick={() => followUp(question)}>
                <Icon size={19} aria-hidden="true" /><span><strong>{question}</strong><small>{detail}</small></span><ArrowRight size={16} aria-hidden="true" />
              </button>)}</div>
          </div>}
          {conversation.error && <Notice action={<Button variant="text" onClick={() => open(null)}>Go to a new chat</Button>}>{conversation.error.message}</Notice>}
          {turns.map((turn) => <div key={turn.id} className="assistant-turn">
            <div className="assistant-entry assistant-entry--user"><div className="assistant-bubble"><strong className="assistant-byline">You</strong><p>{turn.input}</p></div></div>
            <Reply turn={turn} onRetry={(earlier) => send(earlier.input, earlier)} onFeedback={feedback} onFollowUp={followUp} announce={announce} config={config} actionPath={actionPath} />
          </div>)}
          <div ref={bottom} />
        </div>
        <div className="assistant-composer">
          {!dialog && <Notice>{failure}</Notice>}
          <form onSubmit={(event) => { event.preventDefault(); void send(draft); }}>
            <label className="assistant-input-label" htmlFor="assistant-input">Ask a question</label>
            <div className="assistant-input-row">
              <textarea id="assistant-input" rows={2} maxLength={1800} placeholder="Type your question…" ref={composer} value={draft}
                onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault(); void send(draft);
                  }
                }} />
              {pending ? <Button variant="secondary" disabled={!persistedPending} onClick={stop} aria-label="Stop response"><Square size={16} aria-hidden="true" /> Stop</Button>
                : <Button type="submit" disabled={!draft.trim() || creating || Boolean(operation) || Boolean(conversation.error)} aria-label="Send message"><Send size={17} aria-hidden="true" /> Send</Button>}
            </div>
          </form>
          <div className="assistant-composer-note">
            <span><Clock3 size={14} aria-hidden="true" /> {config.privacy || "Avoid sharing OTPs and payment details."}</span>
            {!config.endpoint && <a href="https://www.pmuy.gov.in/Safety_Pledge.aspx" target="_blank" rel="noreferrer">LPG emergency guidance</a>}
          </div>
          <span className="sr-only" role="status">{announcement}</span>
        </div>
      </div>
    </div>
    <Dialog open={drawer} onClose={() => setDrawer(false)} title="Conversation history"><Conversations {...historyProps} /></Dialog>
    <Dialog open={Boolean(dialog)} onClose={() => { if (!saving) setDialog(null); }} title={dialog === "delete" ? "Delete conversation?" : "Rename conversation"}>
      <form className="form-stack" onSubmit={change}>
        {dialog === "delete" ? <p>This permanently removes the conversation and its messages from your history.</p>
          : <Field key={selected} name="title" label="Conversation title" required maxLength={100} defaultValue={conversation.data?.title} />}
        <Notice>{failure}</Notice><div className="actions dialog-actions">
          <Button variant="secondary" onClick={() => setDialog(null)} disabled={saving}>Cancel</Button>
          <Button type="submit" variant={dialog === "delete" ? "danger" : "primary"} busy={saving}>{dialog === "delete" ? "Delete conversation" : "Save title"}</Button>
        </div>
      </form>
    </Dialog>
  </section>;
}
