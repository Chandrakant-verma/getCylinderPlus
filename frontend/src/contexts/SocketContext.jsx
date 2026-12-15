import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { API_URL, getToken, subscribeToToken } from "../api";
import { SocketContext } from "./contexts";

export default function SocketProvider({ children }) {
  const token = useSyncExternalStore(subscribeToToken, getToken);
  const [active, setActive] = useState(null);

  useEffect(() => {
    if (!token) return undefined;
    let disposed = false;
    let socket;
    import("socket.io-client").then(({ io }) => {
      if (disposed) return;
      socket = io(API_URL, { auth: { token }, autoConnect: false });
      setActive({ token, socket });
      socket.connect();
    }).catch(() => {});
    return () => { disposed = true; socket?.disconnect(); };
  }, [token]);

  const value = useMemo(() => ({ socket: active?.token === token ? active?.socket : undefined }), [active, token]);
  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}
