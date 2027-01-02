"use client";

import { useState, useTransition } from "react";
import { formatMoney } from "@/app/format-money";
import { createDoorstepPayment } from "@/app/payments/actions";
import type { DeskBill } from "@/lib/billing-desk";
import { cn } from "@/lib/utils";
import { chipClass, inputClass, moneyButtonClass, PAYMENT_MODES, todayIst, type PaymentMode } from "./ui";

// Records a payment for the bill's customer on the bill's route, through the
// same server action as a doorstep payment: saved as Verified, audited, and
// guarded against an accidental second entry of the same amount that day.
export function PaymentForm({ bill, routeCode, onSaved }: { bill: DeskBill; routeCode: string; onSaved: () => void }) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayIst);
  const [mode, setMode] = useState<PaymentMode>("CASH");
  const [reference, setReference] = useState("");
  // One id per payment attempt, so a double click cannot save it twice.
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, startSaving] = useTransition();

  const amountValue = Number(amount);
  const canSave = Number.isFinite(amountValue) && amountValue > 0 && !saving && (!duplicateWarning || confirmDuplicate);

  const reset = () => {
    setAmount("");
    setReference("");
    setDuplicateWarning(null);
    setConfirmDuplicate(false);
    setSubmissionId(crypto.randomUUID());
  };

  const save = () => {
    if (!canSave) return;
    const form = new FormData();
    form.set("submissionId", submissionId);
    form.set("customerId", bill.customerId);
    form.set("routeId", bill.routeId);
    form.set("amount", amount);
    form.set("paymentDate", date);
    form.set("mode", mode);
    if (reference.trim()) form.set("notes", `Ref: ${reference.trim()}`);
    if (confirmDuplicate) form.set("confirmDuplicate", "true");

    startSaving(async () => {
      const result = await createDoorstepPayment(undefined, form);
      if (result.status === "success") {
        setMessage({ ok: true, text: `${formatMoney(amountValue)} saved as Verified.` });
        reset();
        onSaved();
      } else if (result.message?.includes("Tick to record another")) {
        setDuplicateWarning(result.message);
        setMessage(null);
      } else {
        setMessage({ ok: false, text: result.message ?? "Could not save the payment." });
      }
    });
  };

  return (
    <section className="border-b border-surface-border px-4 py-3">
      <h3 className="mb-2 text-sm font-semibold text-text-primary">Add payment</h3>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          Amount
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && save()}
            inputMode="decimal"
            placeholder={bill.closingBalance > 0 ? String(bill.closingBalance) : "0"}
            className={cn(inputClass, "h-10 text-base")}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          Date
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={cn(inputClass, "h-10")} />
        </label>
      </div>

      <div role="group" aria-label="Payment mode" className="mt-2 grid grid-cols-4 gap-1.5">
        {PAYMENT_MODES.map((option) => (
          <button key={option.value} type="button" aria-pressed={mode === option.value} onClick={() => setMode(option.value)} className={cn(chipClass(mode === option.value), "h-9 rounded-lg")}>
            {option.label}
          </button>
        ))}
      </div>

      {mode !== "CASH" ? (
        <input
          value={reference}
          onChange={(event) => setReference(event.target.value)}
          placeholder="Reference / UTR / cheque no."
          aria-label="Reference number"
          className={cn(inputClass, "mt-2 w-full")}
        />
      ) : null}

      <p className="mt-2 rounded-md bg-surface-muted px-2.5 py-1.5 text-xs text-text-secondary">
        {bill.status === "LOCKED"
          ? "This bill is Locked, so the payment counts towards the next bill."
          : "Saved as Verified. The customer's balance and dues count it straight away; this bill's Received updates when its status next changes or bills are generated again."}
      </p>

      {duplicateWarning ? (
        <label className="mt-2 flex items-center gap-2 text-xs text-status-warning-text">
          <input type="checkbox" checked={confirmDuplicate} onChange={(event) => setConfirmDuplicate(event.target.checked)} className="h-4 w-4" />
          {duplicateWarning}
        </label>
      ) : null}

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-xs text-text-secondary">Route {routeCode} · in Activity log</span>
        <button type="button" onClick={save} disabled={!canSave} className={cn(moneyButtonClass, "h-9 px-4 text-sm")}>
          {saving ? "Saving…" : "Save payment"}
        </button>
      </div>
      {message ? <p className={cn("mt-2 text-xs", message.ok ? "text-status-success-text" : "text-status-danger-text")}>{message.text}</p> : null}
    </section>
  );
}
