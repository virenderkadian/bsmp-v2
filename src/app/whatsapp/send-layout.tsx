"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import type { SkippedCustomer } from "@/lib/notifications/outbox";
import { cn } from "@/lib/utils";

// The one shape every kind of message is sent in: what it needs, who gets it, what the
// customer reads beside it, and one Queue button at the end.

export function SendColumns({ children, preview, previewNote }: { children: ReactNode; preview: string; previewNote: string }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
      <aside className="flex flex-col gap-2 lg:sticky lg:top-20">
        <h3 className="text-sm font-semibold text-text-primary">What the customer receives</h3>
        <div className="rounded-2xl bg-surface-muted p-3">
          <div className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-lg rounded-tl-sm border border-surface-border bg-surface p-3 text-sm leading-relaxed text-text-primary">
            {preview}
          </div>
        </div>
        <p className="text-xs text-text-secondary">{previewNote}</p>
      </aside>
    </div>
  );
}

export function StepCard({ step, title, hint, children }: { step: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-surface-border bg-surface">
      <header className="flex items-start gap-3 border-b border-surface-border px-4 py-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold tabular-nums text-accent-contrast">
          {step}
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold leading-6 text-text-primary">{title}</h3>
          {hint ? <p className="text-xs text-text-secondary">{hint}</p> : null}
        </div>
      </header>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  );
}

export function SendFeedback({ canSend, state }: { canSend: boolean; state: { status: string; message?: string } }) {
  return (
    <div role="status" className="space-y-1 empty:hidden">
      {!canSend ? <p className="text-sm text-text-secondary">Only an admin can queue customer messages.</p> : null}
      {state.message ? (
        <p
          className={cn(
            "text-sm",
            state.status === "error" ? "text-status-danger-text" : state.status === "queued" ? "text-status-success-text" : "text-text-primary",
          )}
        >
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

export function SkippedSection({ skipped }: { skipped: SkippedCustomer[] }) {
  const [open, setOpen] = useState(false);
  if (skipped.length === 0) return null;
  const reasons = [...new Set(skipped.map((entry) => entry.reason))];

  return (
    <section className="rounded-lg border border-surface-border bg-surface">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="text-xl font-semibold tabular-nums text-status-warning-text">{skipped.length}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-text-primary">Skipped. Nothing is sent to them</p>
          <p className="truncate text-xs text-text-secondary">{reasons.slice(0, 3).join(" · ")}</p>
        </div>
        <SecondaryButton type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </SecondaryButton>
      </div>
      {open ? (
        <ul className="max-h-64 divide-y divide-surface-border overflow-y-auto border-t border-surface-border text-sm">
          {skipped.map((entry, index) => (
            <li key={`${entry.customerCode}-${index}`} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-2">
              <span className="text-text-primary">
                {entry.customerCode} · {entry.customerName}
              </span>
              <span className="text-text-secondary">{entry.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function QueueBar({ summary, label, disabled, onQueue }: { summary: string; label: string; disabled: boolean; onQueue: () => void }) {
  return (
    <div className="sticky bottom-2 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-accent bg-surface px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold tabular-nums text-text-primary">{summary}</p>
        <p className="text-xs text-text-secondary">Goes out in small batches. Anyone can be removed in the Outbox before it is sent</p>
      </div>
      <PrimaryButton type="button" onClick={onQueue} disabled={disabled}>
        {label}
      </PrimaryButton>
    </div>
  );
}

export const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
