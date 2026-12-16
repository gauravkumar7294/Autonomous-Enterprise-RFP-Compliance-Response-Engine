"use client";
import { useCallback, useEffect, useState } from "react";

/** Fetch + poll while `active` returns true for the latest data. */
export function usePoll<T>(fetcher: () => Promise<T>, active: (d: T | null) => boolean = () => true, ms = 3000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setData(await fetcher());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [fetcher]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!active(data)) return;
    const t = setInterval(() => void refresh(), ms);
    return () => clearInterval(t);
  }, [data, active, ms, refresh]);

  return { data, error, refresh };
}
