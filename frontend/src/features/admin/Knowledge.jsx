import { useState } from "react";
import { BookOpen, Plus } from "lucide-react";
import { api } from "../../api";
import { useResource } from "../../hooks/useResource";
import { Badge, Button, Card, Dialog, Empty, Field, Notice, PageHeader, Pagination, Select, Skeleton } from "../../ui/Kit";

const endpoint = "/admins/knowledge";
const options = (values) => values.map((value) => ({ value, label: value.replace(/^./u, (character) => character.toUpperCase()) }));

function Editor({ row, metadata, onSaved, onChanged }) {
  const [category, setCategory] = useState(row?.category || "faq");
  const [approved, setApproved] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function save(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const { hi, hinglish, ...document } = fields;
    setBusy("save");
    setError("");
    setSuccess("");
    try {
      const updated = await api(endpoint, { method: "POST", body: { ...document, locales: { hi, hinglish } } });
      onSaved(updated.id);
      setSuccess(updated.status === "published" ? "This version is already published." : "Draft saved.");
    } catch (failure) { setError(failure.message); }
    finally { setBusy(null); }
  }

  async function change(mode) {
    setBusy(mode);
    setError("");
    setSuccess("");
    setConfirmArchive(false);
    try {
      const result = await api(`${endpoint}/${row.id}/${mode}`, {
        method: "POST", ...(mode === "publish" ? { body: { reviewApproved: approved } } : {}),
      });
      setSuccess(mode === "archive" ? "Version archived." : `Version published. ${result.chunks} indexed chunk(s).`);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(null); onChanged(); }
  }

  const status = row?.status;
  return <Card title={row ? `${row.title} · v${row.version}` : "New knowledge document"} action={row && <Badge tone={status === "published" ? "success" : "neutral"}>{status}</Badge>}>
    {row && <dl className="info-list">
      <div><dt>Source</dt><dd>{row.source?.title}</dd></div>
      <div><dt>Index</dt><dd>{row.indexing.status}{row.indexing.chunks ? ` · ${row.indexing.chunks} chunks · ${row.indexing.model} · ${row.indexing.dimensions} dimensions` : ""}</dd></div>
      {row.reviewedOn && <div><dt>Reviewed</dt><dd>{row.reviewedOn}</dd></div>}
    </dl>}
    <Notice>{row?.indexing.error}</Notice>
    <Notice>{error}</Notice><Notice tone="success">{success}</Notice>
    <form className="form-stack" onSubmit={save}>
      <Field label="Document ID" name="slug" required readOnly={Boolean(row)} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={48} defaultValue={row?.slug} hint="Lowercase words separated by hyphens." />
      <Field label="Title" name="title" required maxLength={100} defaultValue={row?.title} />
      <Select label="Category" name="category" value={category} onChange={(event) => setCategory(event.target.value)} options={options(metadata.categories)} />
      <Select label="Audience" name="audience" defaultValue={row?.audience || "customer"} options={options(metadata.audiences)} />
      <Select label="Approved source" name="sourceKey" defaultValue={row?.sourceKey || "booking"}
        options={Object.entries(metadata.sources).map(([value, { title }]) => ({ value, label: title }))} />
      <Field label="Review date" name="reviewedOn" type="date" defaultValue={row?.reviewedOn} required={category === "safety"} />
      <Field label="English content" hint="Use ## for section headings. Localized documents should have one short section.">
        {(props) => <textarea {...props} name="content" rows={8} required maxLength={14000} defaultValue={row?.content} />}
      </Field>
      <Field label="Hindi text (optional)">{(props) => <textarea {...props} name="hi" rows={3} maxLength={2200} defaultValue={row?.locales?.hi} />}</Field>
      <Field label="Hinglish text (optional)">{(props) => <textarea {...props} name="hinglish" rows={3} maxLength={2200} defaultValue={row?.locales?.hinglish} />}</Field>
      <div className="actions"><Button type="submit" busy={busy === "save"} disabled={Boolean(busy)}>Save draft</Button></div>
    </form>
    {row && status !== "archived" && <div className="form-stack card-actions">
      {row.category === "safety" && status === "draft" && <label><input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} /> I verified this safety version against the approved source.</label>}
      <div className="actions">
        <Button variant="secondary" busy={busy === "publish"} disabled={Boolean(busy) || (row.category === "safety" && status === "draft" && !approved)} onClick={() => change("publish")}>
          {status === "draft" ? "Publish saved version" : "Verify or rebuild index"}
        </Button>
        <Button variant="text" disabled={Boolean(busy)} onClick={() => setConfirmArchive(true)}>Archive version</Button>
      </div>
    </div>}
    <Dialog open={confirmArchive} onClose={() => setConfirmArchive(false)} title="Archive this version?">
      <p>Archived versions are removed from customer retrieval.</p>
      <div className="actions dialog-actions"><Button variant="secondary" onClick={() => setConfirmArchive(false)}>Cancel</Button>
        <Button variant="danger" onClick={() => change("archive")}>Archive version</Button></div>
    </Dialog>
  </Card>;
}

export default function Knowledge() {
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const metadata = useResource(`${endpoint}/metadata`);
  const list = useResource(`${endpoint}?page=${page}&search=${encodeURIComponent(search)}`);
  const version = useResource(selected ? `${endpoint}/${selected}` : null);
  return <>
    <PageHeader title="Assistant knowledge" description="Review sources and manage the versions retrieved by the customer assistant.">
      <Button onClick={() => setSelected(null)}><Plus size={17} aria-hidden="true" /> New document</Button>
    </PageHeader>
    <Card title="Knowledge versions">
      <Field name="search" type="search" label="Search documents" value={search} maxLength={80} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
      <Notice>{list.error?.message}</Notice>
      {list.loading && <Skeleton label="Loading knowledge documents" />}
      {list.data?.records.length === 0 && <Empty icon={BookOpen} title="No matching documents" />}
      <div className="actions card-actions">{list.data?.records.map((row) =>
        <Button key={row.id} variant={selected === row.id ? "primary" : "secondary"} onClick={() => setSelected(row.id)}>
          {row.title} · v{row.version} · {row.status}
        </Button>)}</div>
      {list.data?.pages > 1 && <Pagination page={page} pageCount={list.data.pages} total={list.data.total} pageSize={20} setPage={setPage} />}
    </Card>
    <Notice>{metadata.error?.message || version.error?.message}</Notice>
    {(metadata.loading || version.loading) && <Skeleton label="Loading knowledge editor" />}
    {metadata.data && (!selected || version.data) && <Editor key={selected ?? "new"} row={version.data} metadata={metadata.data}
      onSaved={(id) => { setSelected(id); list.refresh(); version.refresh(); }} onChanged={() => { list.refresh(); version.refresh(); }} />}
  </>;
}
