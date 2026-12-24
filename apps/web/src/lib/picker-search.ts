import { useEffect, useState } from "react";

/** Debounce search without allowing a stale selection while typing. */
export function usePickerSearch(value: string, delay = 180) {
  const trimmed = value.trim();
  const [settled, setSettled] = useState(trimmed);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(trimmed), delay);
    return () => clearTimeout(timer);
  }, [trimmed, delay]);
  return { query: settled, waiting: trimmed !== settled, enabled: trimmed.length >= 2 && trimmed === settled };
}
