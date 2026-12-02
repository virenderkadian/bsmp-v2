"use client";

import { QueueBar, SendColumns, SendFeedback, StepCard, plural } from "@/app/whatsapp/send-layout";
import { SecondaryButton } from "@/components/admin/buttons";
import { useMemo, useState, useTransition } from "react";
import { previewNoticeAudienceAction, queueNoticeAction, type PickerState } from "@/app/whatsapp/actions";
import { RecipientPicker } from "@/app/whatsapp/recipient-picker";
import { FormInput } from "@/components/admin/form-input";
import { SelectInput } from "@/components/admin/select-input";
import type { NoticeProduct } from "@/lib/notifications/notices";
import {
  buildRatesText, buildRatesTextHindi, deliveryNoticeValues, hindiUnit, MAX_NOTICE_TEXT, rateChangeValues, toSingleLine,
  ZOEPACT_TEMPLATES, zoepactVariableSchemas,
} from "@/lib/notifications/zoepact-templates";

type NoticeKind = "rate_change_notice_v1" | "delivery_notice_v1";

type RateRow = { key: number; productId: string; name: string; nameHi: string; unit: string; unitHi: string; oldRate: string; newRate: string };
const blankRow = (key: number): RateRow => ({ key, productId: "", name: "", nameHi: "", unit: "", unitHi: "", oldRate: "", newRate: "" });

const OTHER = "__other";

// "2026-12-01" -> "1 December 2026", the way the customer reads it.
function readableDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

// The template with its slots filled, as the customer will read it.
function fill(body: string, values: string[]): string {
  return values.reduce((text, value, index) => text.replace(`{{${index + 1}}}`, value || `[${index + 1}]`), body);
}

// Rate change and delivery notices. Both are approved templates, so the wording around
// the blanks is fixed and the office fills the blanks. The rate change takes any number
// of products: they are joined into one line, because a WhatsApp template value can't
// contain a line break.
export function NoticesPanel({ kind, canSend, products, wording }: { kind: NoticeKind; canSend: boolean; products: NoticeProduct[]; wording: Record<string, { body: string; footer: string }> }) {

  // Rate change
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [rows, setRows] = useState<RateRow[]>([blankRow(1)]);
  // Delivery notice
  const [noticeDate, setNoticeDate] = useState("");
  const [messageHi, setMessageHi] = useState("");
  const [messageEn, setMessageEn] = useState("");

  const [state, setState] = useState<PickerState>({ status: "idle" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();

  const template = ZOEPACT_TEMPLATES[kind];

  const variables = useMemo(() => {
    if (kind === "rate_change_notice_v1") {
      const items = rows
        .filter((row) => row.name.trim() && row.oldRate !== "" && row.newRate !== "")
        .map((row) => ({ name: row.name, nameHi: row.nameHi, unit: row.unit, unitHi: row.unitHi, oldRate: Number(row.oldRate), newRate: Number(row.newRate) }));
      return { effectiveDate: readableDate(effectiveFrom), ratesTextHi: buildRatesTextHindi(items), ratesTextEn: buildRatesText(items) };
    }
    return { date: readableDate(noticeDate), messageHi: toSingleLine(messageHi), messageEn: toSingleLine(messageEn) };
  }, [kind, effectiveFrom, rows, noticeDate, messageHi, messageEn]);

  const check = zoepactVariableSchemas[kind].safeParse(variables);
  const problem = check.success ? null : check.error.issues[0]?.message ?? "Fill in every field";
  const values =
    kind === "rate_change_notice_v1"
      ? rateChangeValues(variables as { effectiveDate: string; ratesTextHi: string; ratesTextEn: string })
      : deliveryNoticeValues(variables as { date: string; messageHi: string; messageEn: string });
  const ratesLength = kind === "rate_change_notice_v1" ? Math.max((variables as { ratesTextHi: string }).ratesTextHi.length, (variables as { ratesTextEn: string }).ratesTextEn.length) : 0;

  // What still has to be filled in, in plain words, so the office isn't left guessing.
  const missing: string[] =
    kind === "rate_change_notice_v1"
      ? [
          !effectiveFrom ? "the date the new rates apply from" : "",
          !rows.some((row) => row.name.trim() && row.oldRate !== "" && row.newRate !== "") ? "a product with its name, old rate and new rate" : "",
        ].filter(Boolean)
      : [
          !noticeDate ? "the date" : "",
          !messageHi.trim() ? "the message in Hindi" : "",
          !messageEn.trim() ? "the message in English" : "",
        ].filter(Boolean);

  const setRow = (key: number, patch: Partial<RateRow>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const pickProduct = (key: number, productId: string) => {
    const product = products.find((entry) => entry.id === productId);
    setRow(key, product
      ? { productId, name: product.name, nameHi: "", unit: product.unit, unitHi: "", oldRate: String(Number(product.defaultRate)) }
      : { productId, name: "", nameHi: "", unit: "", unitHi: "", oldRate: "" });
  };

  const addRow = () => setRows((current) => [...current, blankRow(Math.max(0, ...current.map((row) => row.key)) + 1)]);
  const removeRow = (key: number) => setRows((current) => (current.length > 1 ? current.filter((row) => row.key !== key) : current));

  const chooseWho = () =>
    startTransition(async () => {
      const next = await previewNoticeAudienceAction();
      setState(next);
      setSelected(new Set(next.status === "ready" ? next.rows.map((row) => row.id) : []));
    });

  const queue = () =>
    startTransition(async () => {
      const next = await queueNoticeAction(kind, variables, [...selected]);
      setState(next);
      if (next.status === "queued") setSelected(new Set());
    });

  const ready = state.status === "ready" ? state : null;

  return (
    <SendColumns
      preview={`${fill(wording[kind]?.body ?? template.body, values)}\n\n${wording[kind]?.footer ?? template.footer}`}
      previewNote={`Category: ${template.category}. Meta decides the final category when it reviews the template`}
    >
      <StepCard step={2} title={kind === "rate_change_notice_v1" ? "Fill in the new rates" : "Write the notice"} hint="The template must show Approved on the Templates tab before anything can be sent">
          {kind === "rate_change_notice_v1" ? (
            <div className="space-y-4">
              <FormInput label="New rates apply from" type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} />

              <div className="space-y-3">
                {rows.map((row, index) => (
                  <div key={row.key} className="space-y-2 rounded-lg border border-surface-border p-3">
                    <div className="flex items-end gap-2">
                      <div className="min-w-0 flex-1">
                        <SelectInput
                          label={`Product ${index + 1}`}
                          value={row.productId}
                          onChange={(event) => pickProduct(row.key, event.target.value)}
                          placeholder="Choose a product"
                          options={[...products.map((product) => ({ value: product.id, label: product.name })), { value: OTHER, label: "Other (type a name)" }]}
                        />
                      </div>
                      {rows.length > 1 ? (
                        <SecondaryButton type="button" onClick={() => removeRow(row.key)}>
                          Remove
                        </SecondaryButton>
                      ) : null}
                    </div>
                    {row.productId ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <FormInput label="Name in English" value={row.name} onChange={(event) => setRow(row.key, { name: event.target.value })} />
                        <FormInput
                          label="Name in Hindi"
                          value={row.nameHi}
                          onChange={(event) => setRow(row.key, { nameHi: event.target.value })}
                          placeholder={row.name ? `Empty: shows "${row.name}"` : "भैंस का दूध"}
                        />
                        <FormInput
                          label="Unit in English (empty to hide)"
                          value={row.unit}
                          onChange={(event) => setRow(row.key, { unit: event.target.value })}
                          placeholder="litre, kg"
                        />
                        <FormInput
                          label="Unit in Hindi"
                          value={row.unitHi}
                          onChange={(event) => setRow(row.key, { unitHi: event.target.value })}
                          placeholder={row.unit ? hindiUnit(row.unit) : "लीटर, किलो"}
                        />
                      </div>
                    ) : null}
                    <div className="grid gap-2 sm:grid-cols-2">
                      <FormInput label="Old rate (₹)" type="number" min={0} step="0.01" inputMode="decimal" value={row.oldRate} onChange={(event) => setRow(row.key, { oldRate: event.target.value })} />
                      <FormInput label="New rate (₹)" type="number" min={0} step="0.01" inputMode="decimal" value={row.newRate} onChange={(event) => setRow(row.key, { newRate: event.target.value })} />
                    </div>
                  </div>
                ))}
              </div>

              <SecondaryButton type="button" onClick={addRow}>
                Add another product
              </SecondaryButton>
              <p className="text-xs text-text-secondary">
                Each language’s products go out on one line ({ratesLength} of {MAX_NOTICE_TEXT} characters used).
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <FormInput label="Date" type="date" value={noticeDate} onChange={(event) => setNoticeDate(event.target.value)} />
              <FormInput label="Message in Hindi" value={messageHi} onChange={(event) => setMessageHi(event.target.value)} placeholder="आज दूध की डिलीवरी बंद रहेगी" />
              <FormInput label="Message in English" value={messageEn} onChange={(event) => setMessageEn(event.target.value)} placeholder="There will be no milk delivery today" />
              <p className="text-xs text-text-secondary">Keep each message to one line. Line breaks are removed.</p>
            </div>
          )}

          {problem ? (
            <p className="text-sm text-text-secondary">
              {missing.length > 0 ? `To continue, add ${missing.join(", ")}` : `Check the text: each part must be one line, under ${MAX_NOTICE_TEXT} characters`}
            </p>
          ) : null}
      </StepCard>

      <StepCard step={3} title="Who gets it">
        <SecondaryButton type="button" onClick={chooseWho} disabled={!canSend || pending || problem !== null}>
          {pending ? "Working…" : ready ? "Reload the list" : "Choose who gets it"}
        </SecondaryButton>
        <SendFeedback canSend={canSend} state={state.status === "idle" ? { status: "idle" } : state} />
        {ready && ready.rows.length > 0 ? <RecipientPicker rows={ready.rows} selected={selected} onChange={setSelected} disabled={pending || !canSend} /> : null}
      </StepCard>

      {ready && ready.rows.length > 0 ? (
        <QueueBar summary={`${selected.size} selected`} label={`Queue ${plural(selected.size, "notice")}`} disabled={!canSend || pending || problem !== null || selected.size === 0} onQueue={queue} />
      ) : null}
    </SendColumns>
  );
}
