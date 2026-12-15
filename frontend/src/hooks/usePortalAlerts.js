import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useResource } from "./useResource";

const events = ["notification:changed"];

export function usePortalAlerts(socket, opened) {
  const count = useResource("/notifications/unread-count", { socket, events, interval: 25000 });
  const preview = useResource(opened ? "/notifications?limit=5" : null, { socket, events });
  const [toast, setToast] = useState(null);
  const recent = useRef({ id: null, shownAt: 0 });

  useEffect(() => {
    let timer;
    const received = (record) => {
      const now = Date.now();
      if (!record?.id || document.hidden || recent.current.id === record.id || now - recent.current.shownAt < 4500) return;
      recent.current = { id: record.id, shownAt: now };
      setToast({ text: record.title });
      clearTimeout(timer);
      timer = setTimeout(() => setToast(null), 4500);
    };
    socket.on("notification:changed", received);
    return () => {
      clearTimeout(timer);
      socket.off("notification:changed", received);
    };
  }, [socket]);

  const refresh = () => { count.refresh(); preview.refresh(); };
  const mark = async (id) => {
    try {
      await api(id ? `/notifications/${id}/read` : "/notifications/read-all", { method: "PATCH" });
      refresh();
      return true;
    } catch (error) {
      setToast({ text: error.message, error: true });
      return false;
    }
  };
  return { unread: count.data?.count ?? 0, preview, refresh, mark, toast, dismiss: () => setToast(null) };
}
