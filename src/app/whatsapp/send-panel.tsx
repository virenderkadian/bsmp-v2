"use client";

import { useState } from "react";
import { DeliveryUpdatesPanel } from "@/app/whatsapp/delivery-updates-panel";
import { NoticesPanel } from "@/app/whatsapp/notices-panel";
import { PaymentUpdatesPanel } from "@/app/whatsapp/payment-updates-panel";
import { RemindersPanel } from "@/app/whatsapp/reminders-panel";
import { SendBillsPanel } from "@/app/whatsapp/send-bills-panel";
import type { ConsentSummary } from "@/lib/notifications/consent";
import type { NoticeProduct } from "@/lib/notifications/notices";
import type { SendableMonth } from "@/lib/notifications/outbox";
import { cn } from "@/lib/utils";

const KINDS = [
  { key: "bill", group: "Bills", title: "Monthly bill", detail: "Generated bills of a month" },
  { key: "reminder", group: "Bills", title: "Payment reminder", detail: "Who still owes on the latest bill" },
  { key: "delivery", group: "Updates", title: "Delivery update", detail: "What was delivered on a date" },
  { key: "payment", group: "Updates", title: "Payment receipt", detail: "Verified payments in a date range" },
  { key: "rate", group: "Notices", title: "Rate change notice", detail: "New rates from a date" },
  { key: "notice", group: "Notices", title: "Delivery notice", detail: "A short message in Hindi and English" },
] as const;

type SendKind = (typeof KINDS)[number]["key"];

const isSendKind = (value: string | undefined): value is SendKind => KINDS.some((entry) => entry.key === value);

export function SendPanel({
  canSend,
  months,
  consentSummary,
  products,
  wording,
  initialKind,
}: {
  canSend: boolean;
  months: SendableMonth[];
  consentSummary: ConsentSummary;
  products: NoticeProduct[];
  wording: Record<string, { body: string; footer: string; buttonText: string | null }>;
  // From the address, so anything unrecognised starts on the first type.
  initialKind?: string;
}) {
  const [kind, setKind] = useState<SendKind>(isSendKind(initialKind) ? initialKind : "bill");

  return (
    <div className="flex flex-col gap-4">
      <section>
        <h2 className="mb-2 text-sm font-semibold text-text-primary">1. What do you want to send?</h2>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          {KINDS.map((entry) => {
            const active = kind === entry.key;
            return (
              <button
                key={entry.key}
                type="button"
                aria-pressed={active}
                onClick={() => setKind(entry.key)}
                className={cn(
                  "flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors",
                  active ? "border-accent bg-accent-soft ring-1 ring-accent" : "border-surface-border bg-surface hover:bg-surface-muted",
                )}
              >
                <span className="text-xs text-text-secondary">{entry.group}</span>
                <span className="text-sm font-semibold text-text-primary">{entry.title}</span>
                <span className="hidden text-xs text-text-secondary md:block">{entry.detail}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Each kind mounts fresh: a list chosen for one message can never be queued as another. */}
      {kind === "bill" ? <SendBillsPanel canSend={canSend} months={months} consentSummary={consentSummary} wording={wording} /> : null}
      {kind === "reminder" ? <RemindersPanel canSend={canSend} wording={wording} /> : null}
      {kind === "delivery" ? <DeliveryUpdatesPanel canSend={canSend} wording={wording} /> : null}
      {kind === "payment" ? <PaymentUpdatesPanel canSend={canSend} wording={wording} /> : null}
      {kind === "rate" ? <NoticesPanel key="rate" kind="rate_change_notice_v1" canSend={canSend} products={products} wording={wording} /> : null}
      {kind === "notice" ? <NoticesPanel key="notice" kind="delivery_notice_v1" canSend={canSend} products={products} wording={wording} /> : null}
    </div>
  );
}
