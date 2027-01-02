"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { deliveryBoardAction, queueDeliveryUpdatesAction } from "@/app/whatsapp/actions";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { groupDeliveryRows, type DeliveryCounts, type DeliveryState, type DeliveryStatusRow, type GroupBy } from "@/lib/notifications/delivery-status";
import { cn } from "@/lib/utils";

const STATE_LABEL: Record<DeliveryState, string> = {
  SENT: "Sent",
  CHANGED: "Changed since sent",
  QUEUED: "Queued",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  NOT_SENT: "Not sent",
  CANNOT: "Can't send",
};

const STATE_STYLE: Record<DeliveryState, string> = {
  SENT: "bg-status-success-bg text-status-success-text",
  CHANGED: "bg-status-warning-bg text-status-warning-text",
  QUEUED: "bg-status-info-bg text-status-info-text",
  FAILED: "bg-status-danger-bg text-status-danger-text",
  CANCELLED: "bg-surface-muted text-text-secondary",
  NOT_SENT: "bg-status-warning-bg text-status-warning-text",
  CANNOT: "bg-surface-muted text-text-secondary",
};

const rupees = (value: number) => `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Chip({ state }: { state: DeliveryState }) {
  return <span className={cn("inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", STATE_STYLE[state])}>{STATE_LABEL[state]}</span>;
}

function Summary({ counts }: { counts: DeliveryCounts }) {
  const parts = [
    counts.notSent > 0 ? `${counts.notSent} not sent` : "",
    counts.queued > 0 ? `${counts.queued} queued` : "",
    counts.sent > 0 ? `${counts.sent} sent` : "",
    counts.changed > 0 ? `${counts.changed} changed since sent` : "",
    counts.failed > 0 ? `${counts.failed} failed` : "",
    counts.cancelled > 0 ? `${counts.cancelled} cancelled` : "",
    counts.cannot > 0 ? `${counts.cannot} can't be messaged` : "",
  ].filter(Boolean);
  return <span className="text-xs tabular-nums text-text-secondary">{parts.join(" · ") || "Nothing"}</span>;
}

// Today's deliveries and the state of each message, grouped by route or vehicle, with a
// one-press "Send" for a group. Each route a customer was delivered on gets its own
// message. "Send" queues the ones shown as "Not sent"; "Send again" the ones whose entry
// changed after their message went.
export function DeliveryBoard({ day, canSend, onQueued }: { day: string; canSend: boolean; onQueued?: () => void }) {
  const [rows, setRows] = useState<DeliveryStatusRow[] | null>(null);
  const [loadedAt, setLoadedAt] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [by, setBy] = useState<GroupBy>("route");
  const [onlyUnsent, setOnlyUnsent] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const [sendingKey, setSendingKey] = useState("");

  const load = useCallback(() => {
    startTransition(async () => {
      const next = await deliveryBoardAction(day);
      if (next.status === "error") {
        setError(next.message);
        return;
      }
      setError("");
      setRows(next.rows);
      setMissing(next.missingRoutes);
      setLoadedAt(next.loadedAt);
    });
  }, [day]);

  // The parent keys this component by date, so a new date mounts a clean board.
  useEffect(() => {
    load();
  }, [load]);

  const groups = useMemo(() => groupDeliveryRows(rows ?? [], by), [rows, by]);
  const all = useMemo(() => (rows ? groupDeliveryRows(rows, "route").flatMap((group) => group.sendableIds) : []), [rows]);

  const send = (key: string, ids: string[], label: string, again = false) => {
    if (ids.length === 0) return;
    setSendingKey(key);
    startTransition(async () => {
      const result = await queueDeliveryUpdatesAction(day, ids, again);
      setNote("message" in result ? `${label}: ${result.message}` : "");
      setSendingKey("");
      onQueued?.();
      const next = await deliveryBoardAction(day);
      if (next.status === "ready") {
        setRows(next.rows);
        setMissing(next.missingRoutes);
        setLoadedAt(next.loadedAt);
      }
    });
  };

  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const total = rows ? groupDeliveryRows(rows, by).reduce((sum, group) => sum + group.counts.total, 0) : 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Group by" className="inline-flex rounded-lg border border-surface-border bg-surface-muted p-0.5 text-sm">
          {(["route", "vehicle"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={by === option}
              onClick={() => setBy(option)}
              className={cn(
                "h-8 rounded-md px-3 font-medium transition-colors",
                by === option ? "bg-surface text-text-primary shadow-sm" : "text-text-secondary hover:text-text-primary",
              )}
            >
              By {option}
            </button>
          ))}
        </div>
        <label className="flex min-h-8 items-center gap-2 text-sm text-text-primary">
          <input type="checkbox" checked={onlyUnsent} onChange={(event) => setOnlyUnsent(event.target.checked)} />
          Only to send
        </label>
        <div className="flex items-center gap-2 sm:ml-auto">
          <SecondaryButton type="button" onClick={() => setOpen(open.size > 0 ? new Set() : new Set(groups.map((group) => group.key)))}>
            {open.size > 0 ? "Collapse all" : "Expand all"}
          </SecondaryButton>
          <SecondaryButton type="button" onClick={load} disabled={pending}>
            {pending && sendingKey === "" ? "Refreshing…" : "Refresh"}
          </SecondaryButton>
          <PrimaryButton type="button" className="max-sm:w-full" onClick={() => send("all", all, "All routes")} disabled={!canSend || pending || all.length === 0}>
            {sendingKey === "all" ? "Queueing…" : `Send all not sent (${all.length})`}
          </PrimaryButton>
        </div>
      </div>

      <div role="status" className="space-y-1 empty:hidden">
        {error ? <p className="text-sm text-status-danger-text">{error}</p> : null}
        {note ? <p className="text-sm text-text-primary">{note}</p> : null}
        {rows && missing.length > 0 && total > 0 ? (
          <p className="text-sm text-status-warning-text">
            No entry saved yet for {missing.join(", ")}.
          </p>
        ) : null}
        {rows && total === 0 ? <p className="text-sm text-text-secondary">No deliveries are recorded for this date yet.</p> : null}
        {rows === null && !error ? <p className="text-sm text-text-secondary">Loading deliveries…</p> : null}
      </div>

      <ul className="space-y-2">
        {groups.map((group) => {
          const shown = onlyUnsent ? group.rows.filter((row) => row.state === "NOT_SENT" || row.state === "CHANGED") : group.rows;
          if (onlyUnsent && shown.length === 0) return null;
          const isOpen = open.has(group.key) || onlyUnsent;
          return (
            <li key={group.key} className="rounded-lg border border-surface-border bg-surface">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggle(group.key)}
                  className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left sm:flex-row sm:items-center sm:gap-3"
                >
                  <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-text-primary">
                    <span aria-hidden="true" className={cn("inline-block text-text-secondary transition-transform", isOpen && "rotate-90")}>▸</span>
                    <span className="truncate">{group.label}</span>
                  </span>
                  <Summary counts={group.counts} />
                </button>
                {group.resendIds.length > 0 ? (
                  <SecondaryButton
                    type="button"
                    onClick={() => send(`${group.key}:again`, group.resendIds, group.label, true)}
                    disabled={!canSend || pending}
                  >
                    {sendingKey === `${group.key}:again` ? "Queueing…" : `Send again ${group.resendIds.length}`}
                  </SecondaryButton>
                ) : null}
                <SecondaryButton
                  type="button"
                  onClick={() => send(group.key, group.sendableIds, group.label)}
                  disabled={!canSend || pending || group.sendableIds.length === 0}
                >
                  {sendingKey === group.key ? "Queueing…" : group.sendableIds.length > 0 ? `Send ${group.sendableIds.length}` : "All done"}
                </SecondaryButton>
              </div>
              {isOpen ? (
                <ul className="divide-y divide-surface-border border-t border-surface-border">
                  {shown.map((row) => (
                    <li key={row.pickId} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <span className="w-16 shrink-0 tabular-nums text-text-secondary sm:w-20">{row.code}</span>
                      <span className="min-w-0 flex-1 text-text-primary">
                        <span className="block truncate">{row.name}</span>
                        {by === "vehicle" ? <span className="block text-xs text-text-secondary">{row.routeLabel}</span> : null}
                        {row.reason ? <span className="block text-xs text-text-secondary">{row.reason}</span> : null}
                        <span className="block text-xs tabular-nums text-text-secondary sm:hidden">{rupees(row.amount)}</span>
                      </span>
                      <span className="hidden shrink-0 tabular-nums text-text-secondary sm:inline">{rupees(row.amount)}</span>
                      <Chip state={row.state} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
      {loadedAt ? <p className="text-xs text-text-muted">Updated {new Date(loadedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}. A customer delivered on a morning and an evening route gets a message for each.</p> : null}
    </div>
  );
}
