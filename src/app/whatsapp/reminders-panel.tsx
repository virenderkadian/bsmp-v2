"use client";

import { QueueBar, SendColumns, SendFeedback, SkippedSection, StepCard, plural } from "@/app/whatsapp/send-layout";
import { SecondaryButton } from "@/components/admin/buttons";
import { useState, useTransition } from "react";
import { previewRemindersAction, queueRemindersAction, type PickerState } from "@/app/whatsapp/actions";
import { RecipientPicker } from "@/app/whatsapp/recipient-picker";
import { ZOEPACT_TEMPLATES, monthNames } from "@/lib/notifications/zoepact-templates";

const money = (value: string) =>
  `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// What the customer reads, filled from the real template wording so this can't drift.
function preview(body: string, month: number, amount: string): string {
  const { hi, en } = monthNames(month);
  return body.replace("{{1}}", hi).replace("{{2}}", amount).replace("{{3}}", en).replace("{{4}}", amount);
}

// Reminders go to customers whose LATEST issued bill is unpaid — the same list the
// driver app's Dues screen shows. The office sees everyone eligible, unticks anyone
// who shouldn't get one, and only then queues. Pressing it twice in a day cannot
// message anyone twice.
export function RemindersPanel({ canSend, wording }: { canSend: boolean; wording: Record<string, { body: string; footer: string }> }) {
  const [state, setState] = useState<PickerState>({ status: "idle" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();

  const check = () =>
    startTransition(async () => {
      const next = await previewRemindersAction();
      setState(next);
      // Everyone eligible starts ticked; the office removes the exceptions.
      setSelected(new Set(next.status === "ready" ? next.rows.map((row) => row.id) : []));
    });

  const queue = () =>
    startTransition(async () => {
      const next = await queueRemindersAction([...selected]);
      setState(next);
      if (next.status === "queued") setSelected(new Set());
    });

  const ready = state.status === "ready" ? state : null;
  const skipped = state.status === "ready" || state.status === "queued" ? state.skipped : [];

  const template = wording.payment_reminder_hi_en_v1?.body ?? ZOEPACT_TEMPLATES.payment_reminder_hi_en_v1.body;
  const lastMonth = new Date().getMonth() === 0 ? 12 : new Date().getMonth();

  return (
    <SendColumns preview={preview(template, lastMonth, "2,040.00")} previewNote="Example figures. Each reminder uses that customer’s own month and amount">
      <StepCard step={2} title="Who gets it" hint="Customers who still owe on their latest bill. Amounts under ₹10 are skipped. Nobody can be reminded twice in a day">
        <SecondaryButton type="button" onClick={check} disabled={pending || !canSend}>
          {pending ? "Working…" : ready ? "Check again" : "Check who is eligible"}
        </SecondaryButton>
        <SendFeedback canSend={canSend} state={state.status === "idle" ? { status: "idle" } : state} />
        {ready && ready.rows.length > 0 ? (
          <RecipientPicker rows={ready.rows} selected={selected} onChange={setSelected} disabled={pending || !canSend} detailHeading="Amount outstanding" />
        ) : null}
      </StepCard>

      <SkippedSection skipped={skipped} />

      {ready && ready.rows.length > 0 ? (
        <QueueBar
          summary={`${selected.size} selected${ready.totalOutstanding ? ` · ${money(ready.totalOutstanding)} outstanding across all eligible` : ""}`}
          label={`Queue ${plural(selected.size, "reminder")}`}
          disabled={!canSend || pending || selected.size === 0}
          onQueue={queue}
        />
      ) : null}
    </SendColumns>
  );
}
