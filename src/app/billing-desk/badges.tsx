"use client";

import type { DeskBill, DeskBillStatus } from "@/lib/billing-desk";
import { cn } from "@/lib/utils";
import { dateTimeLabel, STATUS_BADGE, STATUS_LABEL, WHATSAPP } from "./ui";

export function StatusBadge({ status }: { status: DeskBillStatus }) {
  return <span className={cn("inline-flex rounded px-1.5 py-0.5 text-xs font-medium", STATUS_BADGE[status])}>{STATUS_LABEL[status]}</span>;
}

// Bill status in a table row. Admins get a small menu to change it; the change
// itself is confirmed by the screen before anything is saved.
export function StatusMenu({
  bill,
  canChange,
  open,
  onToggle,
  onPick,
}: {
  bill: DeskBill;
  canChange: boolean;
  open: boolean;
  onToggle: () => void;
  onPick: (status: DeskBillStatus) => void;
}) {
  if (!canChange) return <StatusBadge status={bill.status} />;
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title="Change bill status"
        className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium", STATUS_BADGE[bill.status])}
      >
        {STATUS_LABEL[bill.status]}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="absolute left-0 top-7 z-20 w-40 rounded-lg border border-surface-border-strong bg-surface p-1 shadow-lg">
          {(Object.keys(STATUS_LABEL) as DeskBillStatus[]).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => onPick(status)}
              disabled={bill.status === status}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-text-primary hover:bg-surface-muted disabled:bg-surface-muted disabled:text-text-secondary"
            >
              {STATUS_LABEL[status]}
              {bill.status === status ? <span className="text-text-muted">current</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function whatsAppDetail(whatsApp: DeskBill["whatsApp"]) {
  const meta = WHATSAPP[whatsApp.state];
  if (whatsApp.state === "FAILED") return whatsApp.error || meta.hint;
  return whatsApp.at ? dateTimeLabel(whatsApp.at) : meta.hint;
}

export function WhatsAppStatus({ whatsApp, inline }: { whatsApp: DeskBill["whatsApp"]; inline?: boolean }) {
  const meta = WHATSAPP[whatsApp.state];
  const detail = whatsAppDetail(whatsApp);
  if (inline) {
    return (
      <span className="text-xs">
        <span className={cn("font-medium", meta.tone)}>{meta.label}</span>
        {detail ? <span className="text-text-secondary"> {detail}</span> : null}
      </span>
    );
  }
  return (
    <div className="min-w-0">
      <div className={cn("text-xs font-medium", meta.tone)}>{meta.label}</div>
      {detail ? (
        <div className="max-w-28 truncate text-xs text-text-secondary" title={detail}>
          {detail}
        </div>
      ) : null}
    </div>
  );
}
