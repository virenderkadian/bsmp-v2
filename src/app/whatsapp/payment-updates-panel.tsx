"use client";

import { QueueBar, SendColumns, SendFeedback, StepCard, plural } from "@/app/whatsapp/send-layout";
import { SecondaryButton } from "@/components/admin/buttons";
import { useState, useTransition } from "react";
import { previewPaymentUpdatesAction, queuePaymentUpdatesAction, type PaymentPickerState } from "@/app/whatsapp/actions";
import { RecipientPicker } from "@/app/whatsapp/recipient-picker";
import { FormInput } from "@/components/admin/form-input";
import { paymentReceivedValues, ZOEPACT_TEMPLATES } from "@/lib/notifications/zoepact-templates";

// Today in India as YYYY-MM-DD, so the date boxes open on the right day wherever the browser is.
function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}


// "We received your payment": the office picks a date range and sees the VERIFIED payments in
// it, ticks the ones to confirm to the customer, and queues. Only payments the office has
// verified are listed, and only for customers who opted in to payment updates (Consent tab).
// Nothing is sent by itself when a payment is recorded.
export function PaymentUpdatesPanel({ canSend, wording }: { canSend: boolean; wording: Record<string, { body: string; footer: string }> }) {
  const [from, setFrom] = useState(todayIst);
  const [to, setTo] = useState(todayIst);
  const [state, setState] = useState<PaymentPickerState>({ status: "idle" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();

  const reset = () => {
    setState({ status: "idle" });
    setSelected(new Set());
  };

  const find = () =>
    startTransition(async () => {
      const next = await previewPaymentUpdatesAction(from, to);
      setState(next);
      // Every payment that can get a receipt starts ticked; the office removes the exceptions.
      setSelected(new Set(next.status === "ready" ? next.rows.map((row) => row.id) : []));
    });

  const queue = () =>
    startTransition(async () => {
      const next = await queuePaymentUpdatesAction(from, to, [...selected]);
      setState(next);
      if (next.status === "queued") setSelected(new Set());
    });

  const ready = state.status === "ready" ? state : null;
  const sample = ready?.sample ?? null;
  const template = wording.payment_received_v1 ?? ZOEPACT_TEMPLATES.payment_received_v1;
  const message = sample
    ? paymentReceivedValues({ amount: sample.amount, date: sample.date, mode: sample.mode }).reduce((text, value, index) => text.replace(`{{${index + 1}}}`, value), template.body)
    : template.body;

  return (
    <SendColumns
      preview={`${message}\n\n${template.footer}`}
      previewNote={`${sample ? `Shown with ${sample.name}’s real payment.` : "Find verified payments to see a real example."} It states the amount, the date and how it was paid`}
    >
      <StepCard step={2} title="Choose the dates" hint="Only verified payments of customers who opted in to payment updates are listed. One message per payment">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormInput label="From" type="date" value={from} onChange={(event) => { setFrom(event.target.value); reset(); }} />
          <FormInput label="To" type="date" value={to} onChange={(event) => { setTo(event.target.value); reset(); }} />
        </div>
        <SecondaryButton type="button" onClick={find} disabled={!canSend || pending || !from || !to}>
          {pending ? "Working…" : ready ? "Find again" : "Find verified payments"}
        </SecondaryButton>
        <SendFeedback canSend={canSend} state={state.status === "idle" ? { status: "idle" } : state} />
      </StepCard>

      {ready && ready.rows.length > 0 ? (
        <>
          <StepCard step={3} title="Which payments get a receipt" hint="For one route or vehicle, filter the list and press Only these">
            <RecipientPicker rows={ready.rows} selected={selected} onChange={setSelected} disabled={pending || !canSend} detailHeading="Amount received" />
          </StepCard>
          <QueueBar summary={`${selected.size} selected`} label={`Queue ${plural(selected.size, "receipt")}`} disabled={!canSend || pending || selected.size === 0} onQueue={queue} />
        </>
      ) : null}
    </SendColumns>
  );
}
