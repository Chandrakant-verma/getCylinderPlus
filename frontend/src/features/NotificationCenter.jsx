import { Bell, Check, X } from "lucide-react";
import { ActionLink, Button, Dialog, Empty, IconButton, Notice, Skeleton } from "../ui/Kit";
import { formatInstant } from "../domain/delivery";

function destination(portal, notification) {
  const { type, orderId, ticketId, branchId } = notification;
  if (type === "SUPPORT_UPDATED" && ticketId) return `/${portal}/support?ticket=${encodeURIComponent(ticketId)}`;
  if (type === "INVENTORY_LOW" && portal === "admins") return `/admins/inventory${branchId ? `?branch=${encodeURIComponent(branchId)}` : ""}`;
  if (type === "PRICE_UPDATED" && portal === "admins") return "/admins/branches";
  if (!orderId) return null;
  const order = encodeURIComponent(orderId);
  if (portal === "admins") return `/admins/ordersList?order=${order}`;
  if (portal === "captains") return ["DELIVERED", "PAYMENT_SUCCESS", "HANDOVER_VERIFIED"].includes(type)
    ? `/captains/waiting-payment?order=${order}` : `/captains/live-track?order=${order}`;
  if (type === "PAYMENT_SUCCESS") return `/users/successful?order=${order}`;
  if (["HANDOVER_VERIFIED", "PAYMENT_FAILED"].includes(type)) return `/users/payment?order=${order}`;
  return `/users/track-order?order=${order}`;
}

export function NotificationList({ portal, items, loading, error, mark, onNavigate, compact = false }) {
  if (loading) return <Skeleton label="Loading notifications" />;
  if (error && !items?.length) return <Notice>{error.message}</Notice>;
  if (!items?.length) return <Empty icon={Bell} title="No notifications yet">Delivery and account updates will appear here.</Empty>;
  return <div className="notification-list">
    {error && <Notice>{error.message}</Notice>}
    {items.map((item) => {
      const link = destination(portal, item);
      return <article key={item.id} className="notification-item" data-unread={!item.readAt}>
        <span className="notification-dot" aria-hidden="true" />
        <div><strong>{item.title}</strong>{!compact && <p>{item.message}</p>}<time className="muted" dateTime={item.createdAt}>{formatInstant(item.createdAt)}</time></div>
        <div className="actions">
          {!item.readAt && <IconButton label={`Mark ${item.title.toLowerCase()} as read`} onClick={() => mark(item.id)}><Check size={17} /></IconButton>}
          {link && <ActionLink variant="text" to={link} onClick={() => { if (!item.readAt) void mark(item.id); onNavigate?.(); }}>View</ActionLink>}
        </div>
      </article>;
    })}
  </div>;
}

export function NotificationBell({ portal, open, setOpen, center }) {
  return <>
    <IconButton className="portal-bell" label={center.unread ? `Open notifications, ${center.unread} unread` : "Open notifications"} onClick={() => setOpen(true)}>
      <Bell size={18} />{center.unread > 0 && <span className="notification-count" aria-hidden="true">{center.unread > 99 ? "99+" : center.unread}</span>}
    </IconButton>
    <Dialog className="notification-popover" open={open} onClose={() => setOpen(false)} title="Notifications">
      <div className="notification-controls"><span className="muted">{center.unread} unread</span><Button variant="text" disabled={!center.unread} onClick={() => center.mark()}>Mark all as read</Button></div>
      <NotificationList portal={portal} items={center.preview.data?.notifications} loading={center.preview.loading} error={center.preview.error}
        mark={center.mark} onNavigate={() => setOpen(false)} compact />
      <ActionLink className="notification-view-all" variant="secondary" to={`/${portal}/notifications`} onClick={() => setOpen(false)}>View all notifications</ActionLink>
    </Dialog>
    {center.toast && <div className="portal-toast" role={center.toast.error ? "alert" : "status"}><Bell size={17} /><span>{center.toast.text}</span><IconButton label="Dismiss notification" onClick={center.dismiss}><X size={17} /></IconButton></div>}
  </>;
}
