"use client";

import { useEffect, useRef, useState } from "react";

export type LiveEvent =
  | { type: "ticket.updated"; ticketId: string; status: string }
  | { type: "run.started"; ticketId: string }
  | { type: "run.completed"; ticketId: string; runId: string; decision: string }
  | { type: "approval.updated"; ticketId: string; approvalId: string; status: string }
  | { type: "insights.updated"; ticketId: string; runId: string };

const TYPES = ["ticket.updated", "run.started", "run.completed", "approval.updated", "insights.updated"] as const;

/**
 * Subscribes to the API's SSE stream through the BFF. EventSource reconnects on its own; `connected`
 * drives the live indicator, and callers also poll slowly as a fallback.
 */
export function useLiveEvents(onEvent: (e: LiveEvent) => void): { connected: boolean } {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const es = new EventSource("/api/events");
    es.addEventListener("ready", () => setConnected(true));
    es.onerror = () => setConnected(false);
    for (const t of TYPES) {
      es.addEventListener(t, (msg) => {
        try {
          handler.current(JSON.parse((msg as MessageEvent<string>).data) as LiveEvent);
        } catch {
          /* ignore malformed frames */
        }
      });
    }
    return () => es.close();
  }, []);

  return { connected };
}
