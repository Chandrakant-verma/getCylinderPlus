import { useEffect, useState, useSyncExternalStore } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { api, getToken, setToken, subscribeToToken } from "../api";
import { Brand, Button, Card, Notice, Skeleton } from "../ui/Kit";

export default function ProtectedRoute({ role, children, setAccount }) {
  const token = useSyncExternalStore(subscribeToToken, getToken);
  const location = useLocation();
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const current = result?.token === token ? result : null;

  useEffect(() => {
    if (!token) return undefined;
    const controller = new AbortController();
    api(`/${role}s/profile`, { token, signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setAccount(role === "captain" ? data.captain : data);
      setResult({ token });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401 || error.status === 403) setToken(null);
      else setResult({ token, error });
    });
    return () => controller.abort();
  }, [attempt, role, setAccount, token]);

  if (!token) return <Navigate to={`/${role}s/login`} state={{ from: location.pathname + location.search }} replace />;
  if (current && !current.error) return children;

  return <main className="session-page"><Brand /><Card>
    {current?.error ? <Notice action={<Button variant="secondary" onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>Retry</Button>}>{current.error.message}</Notice> : <Skeleton label="Loading account" />}
  </Card></main>;
}
