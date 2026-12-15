import { useCallback, useEffect, useState } from "react";
import { api } from "../api";

export function useResource(path, { socket, events, interval } = {}) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState(null);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (!path) return undefined;
    let request;
    const load = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const data = await api(path, { signal: controller.signal });
        if (!controller.signal.aborted) setResult({ path, data });
      } catch (error) {
        if (!controller.signal.aborted) setResult((last) => ({ path, data: last?.path === path ? last.data : undefined, error }));
      }
    };

    load();
    let queued;
    const update = () => {
      clearTimeout(queued);
      queued = setTimeout(load, 100);
    };
    socket?.on("connect", update);
    events?.forEach((event) => socket?.on(event, update));
    const timer = interval ? setInterval(load, interval) : undefined;
    return () => {
      request?.abort();
      clearInterval(timer);
      clearTimeout(queued);
      socket?.off("connect", update);
      events?.forEach((event) => socket?.off(event, update));
    };
  }, [events, interval, path, socket, version]);

  const current = result?.path === path ? result : undefined;
  return { data: current?.data, error: current?.error, loading: Boolean(path && !current), refresh };
}
