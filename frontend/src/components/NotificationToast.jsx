import { useContext, useEffect } from "react";
import { NotificationContext } from "../contexts/notificationContext";
import "./NotificationToast.css";

const NotificationToast = () => {
  const { toast, setToast } = useContext(NotificationContext);

  useEffect(() => {
    if (!toast) return undefined;
    const timeout = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [toast, setToast]);

  if (!toast) return null;

  return (
    <div className={`app-toast app-toast-${toast.type}`} role="status" aria-live="polite">
      <span className="app-toast-mark" aria-hidden="true">
        {toast.type === "error" ? "!" : "✓"}
      </span>
      <div className="app-toast-copy">
        <strong>{toast.title}</strong>
        <p>{toast.message}</p>
      </div>
      <button type="button" onClick={() => setToast(null)} aria-label="Dismiss notification">
        ×
      </button>
    </div>
  );
};

export default NotificationToast;
