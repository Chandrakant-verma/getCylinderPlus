import { useEffect, useState } from "react";

export function useDebouncedValue(value, delay = 240) {
  const [changed, setChanged] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setChanged(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return changed;
}
