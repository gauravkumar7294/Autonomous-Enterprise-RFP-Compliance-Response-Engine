"use client";

import { useEffect, useState } from "react";
import { api, type Preset } from "@/lib/api";
import { humanize } from "@/lib/format";
import { Button } from "./ui";

/**
 * Demo-only: plays the customer. Creates a ticket in the mock Zendesk, which fires the same signed
 * webhook a real helpdesk would, so the whole intake → agent → guard → approval path runs.
 */
export function TicketComposer({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [form, setForm] = useState({ subject: "", body: "", requesterEmail: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.presets().then(setPresets).catch((e: Error) => setError(`Mock SaaS unavailable: ${e.message}`));
  }, []);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api.compose(form);
      onCreated();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Simulate a customer ticket" className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div className="w-full max-w-2xl animate-fade-in rounded-xl bg-panel shadow-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center border-b border-line px-5 py-3">
          <h2 className="font-semibold">Simulate a customer ticket</h2>
          <span className="ml-2 text-xs text-muted">mock Zendesk → webhook → agent</span>
          <button onClick={onClose} className="ml-auto text-muted hover:text-ink" aria-label="Close">
            ✕
          </button>
        </header>
        <div className="space-y-3 p-5">
          <div>
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Scenarios</div>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setForm({ subject: p.subject, body: p.body, requesterEmail: p.requesterEmail })}
                  className="rounded-full bg-sunken px-2.5 py-1 text-xs text-ink-2 ring-1 ring-inset ring-line hover:bg-accent-soft hover:text-accent-strong"
                  title={p.label}
                >
                  {humanize(p.category)}
                </button>
              ))}
            </div>
          </div>
          <input
            value={form.requesterEmail}
            onChange={(e) => setForm({ ...form, requesterEmail: e.target.value })}
            placeholder="Requester email"
            className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm"
          />
          <input
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
            placeholder="Subject"
            className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm"
          />
          <textarea
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            placeholder="Message"
            rows={7}
            className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm"
          />
          {error && <p role="alert" className="text-sm text-crit">{error}</p>}
        </div>
        <footer className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy || !form.subject || !form.body || !form.requesterEmail}>
            {busy ? "Sending…" : "Send ticket"}
          </Button>
        </footer>
      </div>
    </div>
  );
}
