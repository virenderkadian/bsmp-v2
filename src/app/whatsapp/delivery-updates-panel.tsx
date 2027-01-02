"use client";

import { QueueBar, SendColumns, SendFeedback, StepCard, plural } from "@/app/whatsapp/send-layout";
import { SecondaryButton } from "@/components/admin/buttons";
import { useState, useTransition } from "react";
import { previewDeliveryUpdatesAction, queueDeliveryUpdatesAction, type DeliveryPickerState } from "@/app/whatsapp/actions";
import { RecipientPicker } from "@/app/whatsapp/recipient-picker";
import { FormInput } from "@/components/admin/form-input";
import { ZOEPACT_TEMPLATES } from "@/lib/notifications/zoepact-templates";

// Today in India as YYYY-MM-DD, so the date box opens on the right day wherever the browser is.
function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

// "Your delivery is completed": the office picks a date, sees who was delivered what and
// what each came to, filters and ticks, then queues. Nothing is sent by itself when a
// driver saves a stop.

export function DeliveryUpdatesPanel({ canSend, wording }: { canSend: boolean; wording: Record<string, { body: string; footer: string }> }) {
  const [day, setDay] = useState(todayIst);
  const [state, setState] = useState<DeliveryPickerState>({ status: "idle" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();

  const find = () =>
    startTransition(async () => {
      const next = await previewDeliveryUpdatesAction(day);
      setState(next);
      // Everyone who can get it starts ticked; the office removes the exceptions.
      setSelected(new Set(next.status === "ready" ? next.rows.map((row) => row.id) : []));
    });

  const queue = () =>
    startTransition(async () => {
      const next = await queueDeliveryUpdatesAction(day, [...selected]);
      setState(next);
      if (next.status === "queued") setSelected(new Set());
    });

  const changeDay = (value: string) => {
    setDay(value);
    // A list found for one date must not be queued under another.
    setState({ status: "idle" });
    setSelected(new Set());
  };

  const ready = state.status === "ready" ? state : null;
  const sample = ready?.sample ?? null;
  const body = wording.delivery_completed_v1?.body ?? ZOEPACT_TEMPLATES.delivery_completed_v1.body;
  const footer = wording.delivery_completed_v1?.footer ?? ZOEPACT_TEMPLATES.delivery_completed_v1.footer;
  const money = sample ? Number(sample.amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";

  const message = sample
    ? [sample.date, sample.itemsText, money, sample.date, sample.itemsText, money].reduce(
        (text, value, index) => text.replace(`{{${index + 1}}}`, value),
        body,
      )
    : body;

  return (
    <SendColumns
      preview={`${message}\n\n${footer}`}
      previewNote={`${sample ? `Shown with ${sample.name}’s real figures.` : "Find deliveries to see a real example."} Each message lists the customer’s own products, prices and total for that route`}
    >
      <StepCard step={2} title="Choose the delivery date" hint="Only customers who opted in to delivery updates and were delivered that day are listed. One message per route delivered on">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 sm:max-w-xs">
            <FormInput label="Delivery date" type="date" value={day} onChange={(event) => changeDay(event.target.value)} />
          </div>
          <SecondaryButton type="button" onClick={find} disabled={!canSend || pending || !day}>
            {pending ? "Working…" : ready ? "Find again" : "Find deliveries"}
          </SecondaryButton>
        </div>
        <SendFeedback canSend={canSend} state={state.status === "idle" ? { status: "idle" } : state} />
      </StepCard>

      {ready && ready.rows.length > 0 ? (
        <>
          <StepCard step={3} title="Who gets it" hint="For one route or vehicle, filter the list and press Only these">
            <RecipientPicker rows={ready.rows} selected={selected} onChange={setSelected} disabled={pending || !canSend} detailHeading="Delivery total" />
          </StepCard>
          <QueueBar summary={`${selected.size} selected`} label={`Queue ${plural(selected.size, "delivery update")}`} disabled={!canSend || pending || selected.size === 0} onQueue={queue} />
        </>
      ) : null}
    </SendColumns>
  );
}
