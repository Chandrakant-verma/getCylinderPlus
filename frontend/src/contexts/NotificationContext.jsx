import { useCallback, useRef, useState } from "react";
import { NotificationContext } from "./notificationContext";

const SCOPE_STORAGE_KEY = "getCylinder.notificationScope";

const storageKey = (scope) => `getCylinder.notifications.${encodeURIComponent(scope || "guest")}`;

const readNotifications = (scope) => {
  try {
    return JSON.parse(localStorage.getItem(storageKey(scope)) || "[]");
  } catch {
    return [];
  }
};

const NotificationProvider = ({ children }) => {
  const [notifications, setNotifications] = useState(() => {
    const scope = localStorage.getItem(SCOPE_STORAGE_KEY);
    return readNotifications(scope);
  });
  const scopeRef = useRef(localStorage.getItem(SCOPE_STORAGE_KEY));
  const [toast, setToast] = useState(null);

  const notify = useCallback((title, message, type = "success") => {
    const notification = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title,
      message,
      type,
      createdAt: new Date().toISOString(),
    };

    const next = [notification, ...readNotifications(scopeRef.current)].slice(0, 30);
    localStorage.setItem(storageKey(scopeRef.current), JSON.stringify(next));
    setNotifications(next);
    setToast(notification);
  }, []);

  const setNotificationScope = useCallback((role, identity) => {
    const scope = role && identity ? `${role}:${identity}` : null;
    scopeRef.current = scope;
    if (scope) localStorage.setItem(SCOPE_STORAGE_KEY, scope);
    else localStorage.removeItem(SCOPE_STORAGE_KEY);
    setNotifications(readNotifications(scope));
    setToast(null);
  }, []);

  const clearNotifications = useCallback(() => {
    localStorage.removeItem(storageKey(scopeRef.current));
    setNotifications([]);
  }, []);

  return (
    <NotificationContext.Provider
      value={{ notifications, notify, toast, setToast, clearNotifications, setNotificationScope }}
    >
      {children}
    </NotificationContext.Provider>
  );
};

export default NotificationProvider;
