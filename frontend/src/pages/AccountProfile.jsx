import { useContext, useState } from "react";
import { Building2, CircleUserRound, LogOut, Mail, MapPin, Phone, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, setToken } from "../api";
import { AdminDataContext, CaptainDataContext, UserDataContext } from "../contexts/contexts";
import { personName } from "../domain/orders";
import { Badge, Button, Card, Dialog, Notice, PageHeader } from "../ui/Kit";

export default function AccountProfile({ portal }) {
  const { user } = useContext(UserDataContext);
  const { captain, setCaptain } = useContext(CaptainDataContext);
  const { admin } = useContext(AdminDataContext);
  const account = { users: user, captains: captain, admins: admin }[portal];
  const role = { users: "Customer", captains: "Captain", admins: "Admin" }[portal];
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  async function action(kind) {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "availability") {
        const availability = await api("/captains/availability", { method: "PATCH", body: { acceptingDeliveries: captain.acceptingDeliveries === false } });
        setCaptain((record) => ({ ...record, ...availability }));
        return;
      }
      await api(`/${portal}/${kind === "delete" ? "delete" : "logout"}`, { method: kind === "delete" ? "DELETE" : "POST" });
      setToken(null);
      navigate(`/${portal}/login`, { replace: true });
    } catch (error) {
      if (error.status === 401) {
        setToken(null);
        navigate(`/${portal}/login`, { replace: true });
      } else {
        setError(error.message);
      }
    } finally {
      setBusy(null);
    }
  }

  const details = [[Mail, "Email", account?.email], [Phone, "Contact number", account?.contactNumber],
    [MapPin, "Address", account?.address], [Building2, "Branch", account?.branchName]];
  return <><PageHeader title="Your profile" description="View account and session details." />
    <Card className="focused-card"><div className="profile-heading"><span className="avatar profile-avatar"><CircleUserRound size={29} /></span><div><h2>{personName(account)}</h2><Badge>{role}</Badge></div></div>
      <dl className="info-list">{details.filter(([, , value]) => value).map(([Icon, label, value]) => <div key={label}><dt><Icon size={17} /> {label}</dt><dd>{value}</dd></div>)}</dl>
      {!!error && !deleting && <Notice>{error}</Notice>}
      {portal === "captains" && <div className="availability"><div><strong>Delivery availability</strong><p className="muted">{captain.acceptingDeliveries === false ? "New deliveries are paused." : "You can accept new branch deliveries."}</p></div><Button variant="secondary" busy={busy === "availability"} onClick={() => action("availability")}>{captain.acceptingDeliveries === false ? "Resume" : "Pause"}</Button></div>}
      <div className="actions card-actions"><Button variant="secondary" busy={busy === "logout"} onClick={() => action("logout")}><LogOut size={18} /> Sign out</Button>{portal === "users" && <Button variant="text" onClick={() => { setDeleting(true); setError(null); }}><Trash2 size={17} /> Delete account</Button>}</div>
    </Card>
    <Dialog open={deleting} onClose={() => { if (!busy) setDeleting(false); }} title="Delete your account?"><p className="muted">This removes your account and signs you out. Resolve active deliveries first.</p><Notice>{error}</Notice>
      <div className="actions dialog-actions"><Button variant="secondary" onClick={() => setDeleting(false)} disabled={Boolean(busy)}>Keep account</Button><Button variant="danger" onClick={() => action("delete")} busy={busy === "delete"}>Delete account</Button></div></Dialog>
  </>;
}
