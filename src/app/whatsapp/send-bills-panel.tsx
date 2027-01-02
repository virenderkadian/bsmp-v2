"use client";

import { QueueBar, SendColumns, SendFeedback, SkippedSection, StepCard, plural } from "@/app/whatsapp/send-layout";
import { SecondaryButton } from "@/components/admin/buttons";
import { useState, useTransition } from "react";
import { previewBillsAction, queueBillsAction, type PickerState } from "@/app/whatsapp/actions";
import { RecipientPicker } from "@/app/whatsapp/recipient-picker";
import { EmptyState } from "@/components/admin/empty-state";
import { FormInput } from "@/components/admin/form-input";
import { SelectInput } from "@/components/admin/select-input";
import type { ConsentSummary } from "@/lib/notifications/consent";
import type { SendableMonth } from "@/lib/notifications/outbox";
import { hindiDate, ZOEPACT_TEMPLATES, type MonthlyBillTemplateKey } from "@/lib/notifications/zoepact-templates";

// Filled from the wording actually in use, so the preview can never drift from what
// customers receive (including after the message has been reworded).
function previewOf(
  wording: Record<string, { body: string; footer: string; buttonText?: string | null }>,
  key: MonthlyBillTemplateKey,
  dueDate: string,
): string {
  const template = wording[key] ?? ZOEPACT_TEMPLATES[key];
  const values =
    key === "monthly_bill_link_v1"
      ? ["Ramesh Kumar", "अगस्त", "2,340.00", "Ramesh Kumar", "August", "2,340.00"]
      : ["Ramesh Kumar", "अगस्त 2026", "2,340.00", hindiDate(dueDate) ?? "5 सितंबर 2026"];
  const body = values.reduce((text, value, index) => text.replace(`{{${index + 1}}}`, value), template.body as string);
  const button = "buttonText" in template && template.buttonText ? template.buttonText : "View bill";
  const picture = key === "monthly_bill_image_v1" ? "[ Picture of the customer’s bill ]" : "";
  return [picture, body, template.footer, `[ ${button} ]`].filter(Boolean).join("\n\n");
}

const SEND_STYLES = [
  { withImage: true, label: "Bill picture + link", hint: "The bill shows in the chat as a picture, with the View bill button below" },
  { withImage: false, label: "Link only", hint: "The message and the View bill button, no picture" },
] as const;

// Picture or link only, for the whole run. The picture needs its own approved template.
function SendStyle({ withImage, imageReady, disabled, onChange }: { withImage: boolean; imageReady: boolean; disabled: boolean; onChange: (withImage: boolean) => void }) {
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="How to send" className="grid gap-2 sm:grid-cols-2">
        {SEND_STYLES.map((style) => {
          const unavailable = style.withImage && !imageReady;
          const checked = withImage === style.withImage;
          return (
            <label
              key={style.label}
              className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                checked ? "border-accent bg-accent-soft" : "border-surface-border bg-surface hover:bg-surface-muted"
              } ${unavailable || disabled ? "cursor-not-allowed opacity-60" : ""}`}
            >
              <input
                type="radio"
                name="bill-send-style"
                className="mt-1 accent-[var(--accent)]"
                checked={checked}
                disabled={unavailable || disabled}
                onChange={() => onChange(style.withImage)}
              />
              <span>
                <span className="block font-medium text-text-primary">{style.label}</span>
                <span className="block text-xs text-text-secondary">{style.hint}</span>
              </span>
            </label>
          );
        })}
      </div>
      {!imageReady ? (
        <p className="text-xs text-text-secondary">
          Bill picture becomes available once Meta approves bsmp_monthly_bill_image_v1. Submit it from the Templates tab
        </p>
      ) : null}
    </div>
  );
}

// Today in India as YYYY-MM-DD, the earliest last date to pay.
function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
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
  const [dueDate, setDueDate] = useState("");
  const [withImage, setWithImage] = useState(false);
  const [sendAgain, setSendAgain] = useState(false);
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
      // The picture by default once its template is approved.
      setWithImage(next.status === "ready" && next.billImageReady === true);
    });

  const queue = () =>
    startTransition(async () => {
      const next = await queueBillsAction(selectedMonth, [...selected], dueDate, withImage, sendAgain);
      setState(next);
      if (next.status === "queued") setSelected(new Set());
    });

  const changeMonth = (value: string) => {
    setSelectedMonth(value);
    // A list built for one month must not be queued under another.
    setState({ status: "idle" });
    setSelected(new Set());
    setDueDate("");
    setSendAgain(false);
  };

  const ready = state.status === "ready" ? state : null;
  // Bills go out with v2, or v2's words with a picture on top; v1 was never used and is not sent.
  const imageReady = ready?.billImageReady === true;
  const template: MonthlyBillTemplateKey = withImage && imageReady ? "monthly_bill_image_v1" : "monthly_bill_link_v2";
  const needsDueDate = true;
  const waitingForApproval = !(withImage && imageReady) && ready?.billTemplate === "monthly_bill_link_v1";
  const skipped = state.status === "ready" || state.status === "queued" ? state.skipped : [];

  return (
    <SendColumns preview={previewOf(wording, template, dueDate)} previewNote={`Example figures. Real messages use each customer’s own name and amount${template === "monthly_bill_image_v1" ? ", and a picture of their own bill" : ""}. View bill opens the full bill`}>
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
        <>
        {needsDueDate ? (
          <StepCard step={3} title="Last date to pay" hint="Printed in every message of this run">
            <div className="sm:max-w-xs">
              <FormInput label="Last date to pay" type="date" min={todayIst()} value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
            </div>
          </StepCard>
        ) : null}
        <StepCard step={needsDueDate ? 4 : 3} title="How to send" hint="For every message in this run">
          <SendStyle withImage={template === "monthly_bill_image_v1"} imageReady={imageReady} disabled={pending || !canSend} onChange={setWithImage} />
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-surface-border px-3 py-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 accent-[var(--accent)]"
              checked={sendAgain}
              disabled={pending || !canSend}
              onChange={(event) => setSendAgain(event.target.checked)}
            />
            <span>
              <span className="block font-medium text-text-primary">Send again to customers who already got this bill</span>
              <span className="block text-xs text-text-secondary">
                Off: they are left out, so nobody gets it twice by mistake. On: they get it again, except anyone whose bill is still waiting or went out in the last 10 minutes
              </span>
            </span>
          </label>
        </StepCard>
        <StepCard step={needsDueDate ? 5 : 4} title="Who gets it">
          <RecipientPicker rows={ready.rows} selected={selected} onChange={setSelected} disabled={pending || !canSend} detailHeading="Amount due" />
        </StepCard>
        </>
      ) : null}

      {waitingForApproval ? (
        <p className="rounded-lg border border-surface-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-text">
          Bills can be queued once Meta approves the new bill template. Submit bsmp_monthly_bill_v2 from the Templates tab
        </p>
      ) : null}

      <SkippedSection skipped={skipped} />

      {ready && ready.rows.length > 0 ? (
        <QueueBar summary={`${selected.size} selected${needsDueDate && !dueDate ? " · choose the last date to pay" : ""}`} label={`Queue ${plural(selected.size, "bill message")}`} disabled={!canSend || pending || waitingForApproval || selected.size === 0 || (needsDueDate && !dueDate)} onQueue={queue} />
      ) : null}
    </SendColumns>
  );
}
