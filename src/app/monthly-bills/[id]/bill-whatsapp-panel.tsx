"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { resendBillAction, type WhatsAppActionState } from "@/app/whatsapp/actions";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { Dialog } from "@/components/admin/dialog";
import { FormInput } from "@/components/admin/form-input";
import { StatusBadge } from "@/components/admin/status-badge";
import type { BillMessageHistory } from "@/lib/notifications/outbox";

const STATUS: Record<BillMessageHistory["messages"][number]["status"], { label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" }> = {
  PENDING: { label: "Waiting", tone: "info" },
  SENDING: { label: "Sending", tone: "info" },
  SENT: { label: "Sent", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

function money(value: string): string {
  return `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

// The bill's WhatsApp messages, and a way to send it again when a customer lost it,
// never got it, or asks for it. Admins only, like every other customer message.
export function BillWhatsAppPanel({ billId, history }: { billId: string; history: BillMessageHistory }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dueDate, setDueDate] = useState(history.suggestedDueDate);
  const [result, setResult] = useState<WhatsAppActionState>({ status: "idle" });
  const [pending, startTransition] = useTransition();

  const latest = history.messages[0];
  const sentBefore = history.messages.length > 0;
  const lastSent = history.messages.find((message) => message.status === "SENT");
  const actionLabel = sentBefore ? "Send again on WhatsApp" : "Send on WhatsApp";

  const send = () =>
    startTransition(async () => {
      const next = await resendBillAction(billId, dueDate);
      setResult(next);
      if (next.status === "success") {
        setOpen(false);
        router.refresh();
      }
    });

  return (
    <section className="mt-4 rounded-xl border border-surface-border bg-surface px-4 py-3 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="font-medium text-text-primary">WhatsApp</span>
          {latest ? (
            <>
              <StatusBadge tone={STATUS[latest.status].tone}>{STATUS[latest.status].label}</StatusBadge>
              <span className="text-text-secondary">
                {lastSent ? `Last sent ${when(lastSent.sentAt ?? lastSent.createdAt)}` : `Queued ${when(latest.createdAt)}`}
                {history.messages.length > 1 ? ` · ${history.messages.length} messages` : ""}
              </span>
            </>
          ) : (
            <span className="text-text-secondary">Not sent yet</span>
          )}
        </div>
        <SecondaryButton
          type="button"
          onClick={() => {
            setResult({ status: "idle" });
            setOpen(true);
          }}
          disabled={!history.eligible || Boolean(history.blockReason)}
          title={history.ineligibleReason ?? history.blockReason ?? undefined}
        >
          {actionLabel}
        </SecondaryButton>
      </div>

      {!history.eligible && history.ineligibleReason ? (
        <p className="mt-2 text-xs text-text-muted">Cannot be sent: {history.ineligibleReason}</p>
      ) : history.blockReason ? (
        <p className="mt-2 text-xs text-text-muted">{history.blockReason}</p>
      ) : null}
      {result.status === "success" ? <p className="mt-2 text-xs text-status-success-text">{result.message}</p> : null}

      <Dialog
        open={open}
        title={actionLabel}
        description={
          lastSent
            ? `This bill was last sent on ${when(lastSent.sentAt ?? lastSent.createdAt)}. The customer will get a new message with a fresh link.`
            : "The customer gets the bill message with a link to the full bill."
        }
        onClose={() => setOpen(false)}
        footer={
          <>
            <SecondaryButton type="button" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="button" onClick={send} disabled={pending || !dueDate}>
              {pending ? "Queueing…" : sentBefore ? "Send again" : "Send"}
            </PrimaryButton>
          </>
        }
      >
        <div className="space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-text-muted">To</dt>
            <dd className="tabular-nums text-text-primary">{history.recipient}</dd>
            <dt className="text-text-muted">Amount due</dt>
            <dd className="tabular-nums text-text-primary">{money(history.amountDue)}</dd>
          </dl>
          <p className="text-xs text-text-muted">The amount is the bill&apos;s balance now, so any payment made since the last message is already taken off.</p>
          <div className="sm:max-w-xs">
            <FormInput label="Last date to pay" type="date" min={todayIst()} value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </div>

          {history.messages.length > 0 ? (
            <div>
              <p className="mb-1 text-xs font-medium text-text-secondary">Earlier messages</p>
              <ul className="divide-y divide-surface-border rounded-lg border border-surface-border text-sm">
                {history.messages.map((message) => (
                  <li key={message.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <StatusBadge tone={STATUS[message.status].tone}>{STATUS[message.status].label}</StatusBadge>
                    <span className="tabular-nums text-text-secondary">{when(message.sentAt ?? message.createdAt)}</span>
                    {message.resend ? <span className="text-xs text-text-muted">Resend</span> : null}
                    {message.status === "FAILED" && message.lastError ? (
                      <span className="w-full truncate text-xs text-text-muted" title={message.lastError}>{message.lastError}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {result.status === "error" ? <p className="text-sm text-status-danger-text">{result.message}</p> : null}
        </div>
      </Dialog>
    </section>
  );
}
