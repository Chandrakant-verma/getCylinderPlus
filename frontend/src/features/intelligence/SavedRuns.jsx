import { useState } from "react";
import { Download, Sparkles } from "lucide-react";
import { api } from "../../api";
import { useResource } from "../../hooks/useResource";
import { Badge, Button, Card, DataTable, Dialog, Empty, Notice, Select, Skeleton } from "../../ui/Kit";
import { AnomalyTable, Chart, Comparisons, ForecastResult, Recommendations } from "./Panels";
import { dateTime, endpoint, optionsFor, periodLabel } from "./display";

function Observations({ data }) {
  if (!data.observations.length) return <Empty title="No significant observations for these filters">Insights depend on the sample size and measured change.</Empty>;
  return <div className="intelligence-observations">{data.observations.map((item) => <article key={item.id}>
    <div className="intelligence-observation-title"><h3>{item.title}</h3><Badge tone={item.priority === "high" ? "danger" : "warning"}>{item.priority}</Badge></div>
    <p>{item.observation}</p><small className="muted">{item.category} · {item.current.name} · {item.current.sampleSize ?? 0} records</small>
    <details><summary>Evidence and limitations</summary><p>{item.current.definition}</p>{item.limitations.map((note) => <p key={note}>{note}</p>)}</details>
  </article>)}</div>;
}

export default function SavedRuns({ kind, selection, options }) {
  const reports = kind === "reports";
  const [type, setType] = useState("custom");
  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState("");
  const [failure, setFailure] = useState("");
  const [remove, setRemove] = useState(null);
  const [pendingRequest, setPendingRequest] = useState(null);
  const history = useResource(`${endpoint}/${kind}?page=${page}`);
  const item = useResource(selected ? `${endpoint}/${kind}/${selected}` : null);
  const data = item.data?.result;
  const names = options?.reports ?? {};
  const title = reports ? names[item.data?.type] || "Business report" : "Insight run";

  async function generate() {
    const signature = JSON.stringify([selection, type]);
    const requestId = pendingRequest?.signature === signature ? pendingRequest.id : crypto.randomUUID();
    setPendingRequest({ id: requestId, signature });
    setBusy("generate");
    setFailure("");
    try {
      const row = await api(`${endpoint}/${kind}`, { method: "POST", body: { requestId, selection, ...(reports ? { type } : {}) } });
      setSelected(row.id);
      setPage(1);
      if (row.status === "ready") setPendingRequest(null);
      item.refresh();
      history.refresh();
    } catch (error) { setFailure(error.message); }
    finally { setBusy(""); }
  }

  async function download(format) {
    setBusy(format);
    setFailure("");
    try {
      const blob = await api(`${endpoint}/reports/${selected}/download/${format}`, { format: "blob" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `getcylinder-${item.data.type}-${data.period.from}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) { setFailure(error.message); }
    finally { setBusy(""); }
  }

  async function deleteRun() {
    setBusy("delete");
    try {
      await api(`${endpoint}/${kind}/${remove}`, { method: "DELETE" });
      if (selected === remove) setSelected(null);
      setRemove(null);
      history.refresh();
    } catch (error) { setFailure(error.message); }
    finally { setBusy(""); }
  }

  return <>
    <Card title={reports ? "Generate a business report" : "Generate business insights"} description={reports ? "Save selected figures with evidence and a downloadable summary." : "Compare the selected period with an equivalent baseline."}>
      <div className="actions intelligence-generate">
        {reports && <Select label="Report type" value={type} onChange={(event) => setType(event.target.value)} options={optionsFor(Object.entries(names))} />}
        <Button onClick={generate} busy={busy === "generate"} disabled={Boolean(busy) || (reports && !Object.keys(names).length)}>
          <Sparkles size={17} /> {reports ? "Generate report" : "Generate insights"}</Button>
      </div>
      <Notice>{failure || item.error?.message}</Notice>
    </Card>
    {item.loading && <Card><Skeleton label="Loading saved evidence" /></Card>}
    {item.data?.status === "processing" && <Notice tone="info" action={<Button variant="text" onClick={item.refresh}>Check progress</Button>}>This run is still processing.</Notice>}
    {item.data?.status === "failed" && <Notice action={<Button variant="text" onClick={generate}>Retry run</Button>}>The run was interrupted.</Notice>}
    {data && <Card title={title} description={`${periodLabel(data.period)} · ${data.source}`} action={<Badge>Saved snapshot</Badge>}>
      <div className="intelligence-report-intro"><p>{data.headline}</p><p className="muted">Generated {dateTime(data.generatedAt)}</p></div>
      {reports && <>
        <div className="actions card-actions"><Button variant="secondary" busy={busy === "pdf"} disabled={Boolean(busy)} onClick={() => download("pdf")}><Download size={17} /> Download PDF</Button>
          <Button variant="secondary" busy={busy === "csv"} disabled={Boolean(busy)} onClick={() => download("csv")}><Download size={17} /> Download CSV</Button></div>
        <div className="intelligence-report-trend"><Chart kind="revenue" data={data.daily} /></div>
        <Comparisons {...data} />
        {data.forecast && <ForecastResult data={data.forecast} />}
        {data.anomalies?.length > 0 && <AnomalyTable rows={data.anomalies} />}
      </>}
      <Observations data={data} />
      <Recommendations rows={data.observations.map(({ recommendation }) => recommendation)} />
    </Card>}
    <Card title={reports ? "Report history" : "Insight history"}>
      {history.loading && <Skeleton label="Loading run history" />}
      <Notice>{history.error?.message}</Notice>
      <DataTable label={reports ? "Saved business reports" : "Saved insight runs"} rows={history.data?.runs ?? []} empty="No saved runs yet" columns={[
        { key: "type", title: "Type", render: (row) => reports ? names[row.type] : "Business insights" },
        { key: "date", title: "Generated", render: (row) => dateTime(row.createdAt) },
        { key: "status", title: "Status", render: (row) => <Badge>{row.status}</Badge> },
        { key: "open", title: "Actions", render: (row) => <div className="actions"><Button variant="text" onClick={() => setSelected(row.id)}>Open</Button>
          <Button variant="text" onClick={() => setRemove(row.id)}>Delete</Button></div> },
      ]} pageSize={15} />
      {(page > 1 || history.data?.hasMore) && <div className="actions"><Button variant="text" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button variant="text" disabled={!history.data?.hasMore} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </Card>
    <Dialog open={Boolean(remove)} onClose={() => setRemove(null)} title="Delete saved run?"><p>The saved snapshot and its exports will be removed.</p>
      <div className="actions dialog-actions"><Button variant="secondary" onClick={() => setRemove(null)}>Keep run</Button>
        <Button variant="danger" busy={busy === "delete"} onClick={deleteRun}>Delete saved run</Button></div></Dialog>
  </>;
}
