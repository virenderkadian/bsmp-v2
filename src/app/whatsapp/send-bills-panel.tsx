"use client";

import { QueueBar, SendColumns, SendFeedback, SkippedSection, StepCard, plural } from "@/app/whatsapp/send-layout";
import { SecondaryButton } from "@/components/admin/buttons";
import { useState, useTransition } from "react";
import { previewBillsAction, queueBillsAction, type PickerState } from "@/app/whatsapp/actions";
import { RecipientPicker } from "@/app/whatsapp/recipient-picker";
import { EmptyState } from "@/components/admin/empty-state";
import { SelectInput } from "@/components/admin/select-input";
import type { ConsentSummary } from "@/lib/notifications/consent";
import type { SendableMonth } from "@/lib/notifications/outbox";
import { ZOEPACT_TEMPLATES } from "@/lib/notifications/zoepact-templates";

// Filled from the wording actually in use, so the preview can never drift from what
// customers receive (including after the message has been reworded).
function previewOf(wording: Record<string, { body: string; footer: string; buttonText?: string | null }>): string {
  const template = wording.monthly_bill_link_v1 ?? ZOEPACT_TEMPLATES.monthly_bill_link_v1;
  const body = template.body
    .replace("{{1}}", "Ramesh Kumar").replace("{{2}}", "अगस्त").replace("{{3}}", "2,340.00")
    .replace("{{4}}", "Ramesh Kumar").replace("{{5}}", "August").replace("{{6}}", "2,340.00");
  const button = "buttonText" in template && template.buttonText ? template.buttonText : "View bill";
  return [body, template.footer, `[ ${button} ]`].join("\n\n");
}

// Same steps as the Reminders tab: see the eligible customers for the month, untick
// anyone who shouldn't get a message, then queue exactly the ticked ones.
export function SendBillsPanel({
  canSend,
  months,
  consentSummary,
  wording,
}: {
  canSend: boolean;
  months: SendableMonth[];
  consentSummary: ConsentSummary;
  wording: Record<string, { body: string; footer: string; buttonText?: string | null }>;
}) {
  const [selectedMonth, setSelectedMonth] = useState(months[0]?.value ?? "");
  const [state, setState] = useState<PickerState>({ status: "idle" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();

  if (months.length === 0) {
    return (
      <EmptyState message="No generated bills yet. Generate a month's bills first — draft bills are never sent, because their figures can still change." />
    );
  }

  const check = () =>
    startTransition(async () => {
      const next = await previewBillsAction(selectedMonth);
      setState(next);
      setSelected(new Set(next.status === "ready" ? next.rows.map((row) => row.id) : []));
    });

  const queue = () =>
    startTransition(async () => {
      const next = await queueBillsAction(selectedMonth, [...selected]);
      setState(next);
      if (next.status === "queued") setSelected(new Set());
    });

  const changeMonth = (value: string) => {
    setSelectedMonth(value);
    // A list built for one month must not be queued under another.
    setState({ status: "idle" });
    setSelected(new Set());
  };

  const ready = state.status === "ready" ? state : null;
  const skipped = state.status === "ready" || state.status === "queued" ? state.skipped : [];

  return (
    <SendColumns preview={previewOf(wording)} previewNote="Example figures. Real messages use each customer’s own name and amount. View bill opens the full bill">
      <StepCard step={2} title="Choose the month" hint="Only generated and locked bills are sent. Drafts never are">
        <p className="text-xs tabular-nums text-text-secondary">
          {consentSummary.optedIn} can be messaged · {consentSummary.eligibleNotOptedIn} not agreed · {consentSummary.unreachable} without a usable number
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 sm:max-w-xs">
            <SelectInput
              label="Billing month"
              name="billingMonth"
              value={selectedMonth}
              onChange={(event) => changeMonth(event.target.value)}
              options={months.map((entry) => ({ value: entry.value, label: `${entry.label} — ${plural(entry.billCount, "bill")}` }))}
              className="w-full"
            />
          </div>
          <SecondaryButton type="button" onClick={check} disabled={!canSend || pending || consentSummary.optedIn === 0}>
            {pending ? "Working…" : ready ? "Check again" : "Check who is eligible"}
          </SecondaryButton>
        </div>
        {consentSummary.optedIn === 0 ? (
          <p className="text-sm text-status-warning-text">
            No customer has WhatsApp consent recorded yet. Open the Consent tab first: nothing will queue until someone has opted in.
          </p>
        ) : null}
        <SendFeedback canSend={canSend} state={state.status === "idle" ? { status: "idle" } : state} />
      </StepCard>

      {ready && ready.rows.length > 0 ? (
        <StepCard step={3} title="Who gets it">
          <RecipientPicker rows={ready.rows} selected={selected} onChange={setSelected} disabled={pending || !canSend} detailHeading="Amount due" />
        </StepCard>
      ) : null}

      <SkippedSection skipped={skipped} />

      {ready && ready.rows.length > 0 ? (
        <QueueBar summary={`${selected.size} selected`} label={`Queue ${plural(selected.size, "bill message")}`} disabled={!canSend || pending || selected.size === 0} onQueue={queue} />
      ) : null}
    </SendColumns>
  );
}
