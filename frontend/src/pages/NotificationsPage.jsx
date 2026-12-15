import { useContext, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { SocketContext } from "../contexts/contexts";
import { NotificationList } from "../features/NotificationCenter";
import { useResource } from "../hooks/useResource";
import { Button, Card, PageHeader } from "../ui/Kit";

const events = ["notification:changed"];

export default function NotificationsPage({ portal }) {
  const center = useOutletContext();
  const { socket } = useContext(SocketContext);
  const [pages, setPages] = useState([""]);
  const cursor = pages.at(-1);
  const { data, error, loading, refresh } = useResource(`/notifications?limit=12&before=${encodeURIComponent(cursor)}`, { socket, events });

  async function mark(id) {
    if (await center.mark(id)) refresh();
  }

  return <>
    <PageHeader title="Notifications" description={`${center.unread} unread · Your delivery and account updates`}>
      <Button variant="secondary" disabled={!center.unread} onClick={() => mark()}>Mark all as read</Button>
    </PageHeader>
    <Card title="Notification history">
      <NotificationList portal={portal} items={data?.notifications} loading={loading} error={error} mark={mark} />
      {error && <Button variant="text" onClick={refresh}>Retry</Button>}
      {(pages.length > 1 || data?.nextCursor) && <div className="pagination">
        <Button variant="secondary" disabled={pages.length === 1 || loading} onClick={() => setPages((value) => value.slice(0, -1))}>Newer</Button>
        <Button variant="secondary" disabled={!data?.nextCursor || loading} onClick={() => setPages((value) => [...value, data.nextCursor])}>Older</Button>
      </div>}
    </Card>
  </>;
}
