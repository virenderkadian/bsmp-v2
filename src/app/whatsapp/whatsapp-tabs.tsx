"use client";

import { useState } from "react";
import { ConsentPanel } from "@/app/whatsapp/consent-panel";
import { OutboxPanel } from "@/app/whatsapp/outbox-panel";
import { SendPanel } from "@/app/whatsapp/send-panel";
import { TodayPanel } from "@/app/whatsapp/today-panel";
import { TemplatesPanel } from "@/app/whatsapp/templates-panel";
import { MasterTabs } from "@/components/admin/master-tabs";
import type { ConsentCustomer, ConsentSummary } from "@/lib/notifications/consent";
import type { NoticeProduct } from "@/lib/notifications/notices";
import type { BatchProgress, FailedMessage, OutboxCounts, PendingMessage, SendableMonth } from "@/lib/notifications/outbox";

type WhatsAppTab = "send" | "today" | "outbox" | "consent" | "templates";

export function WhatsAppTabs({
  canSend,
  months,
  batches,
  failed,
  waiting,
  counts,
  products,
  wording,
  consentSummary,
  consentCustomers,
  initialSend,
  initialTab,
  initialDay,
}: {
  canSend: boolean;
  months: SendableMonth[];
  batches: BatchProgress[];
  failed: FailedMessage[];
  waiting: PendingMessage[];
  counts: OutboxCounts;
  products: NoticeProduct[];
  // The wording each template is sent with right now, for the previews.
  wording: Record<string, { body: string; footer: string; buttonText: string | null }>;
  consentSummary: ConsentSummary;
  consentCustomers: ConsentCustomer[];
  // The message type another screen asked to start on.
  initialSend?: string;
  initialTab?: "today";
  initialDay?: string;
}) {
  const [activeTab, setActiveTab] = useState<WhatsAppTab>(initialTab ?? "send");

  return (
    <>
      <MasterTabs
        activeValue={activeTab}
        tabs={[
          { value: "send", label: "Send" },
          { value: "today", label: "Today" },
          // Still waiting to leave: "is it still going?" is asked more often than the Outbox is opened.
          { value: "outbox", label: "Outbox", count: counts.waiting },
          { value: "consent", label: "Consent", count: consentSummary.optedIn },
          { value: "templates", label: "Templates" },
        ]}
        onChange={setActiveTab}
      />

      {/* Kept mounted so that looking at another tab does not throw away a half-built send. */}
      <div className={activeTab === "send" ? undefined : "hidden"}>
        <SendPanel initialKind={initialSend} canSend={canSend} months={months} consentSummary={consentSummary} products={products} wording={wording} />
      </div>
      {activeTab === "today" ? <TodayPanel canSend={canSend} initialDay={initialDay} /> : null}
      {activeTab === "outbox" ? (
        <OutboxPanel canSend={canSend} batches={batches} failed={failed} waiting={waiting} counts={counts} />
      ) : null}
      {activeTab === "consent" ? <ConsentPanel canSend={canSend} customers={consentCustomers} /> : null}
      {activeTab === "templates" ? <TemplatesPanel /> : null}
    </>
  );
}
