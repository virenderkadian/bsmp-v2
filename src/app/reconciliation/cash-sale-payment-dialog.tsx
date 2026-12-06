"use client";

import { useActionState, useCallback, useEffect, useState } from "react";
import { recordCashSalePayment, type ActionState } from "@/app/reconciliation/actions";
import { shortDate } from "@/app/reconciliation/shared";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { Dialog } from "@/components/admin/dialog";
import { FormInput } from "@/components/admin/form-input";
import { SelectInput } from "@/components/admin/select-input";
import { todayInIndia } from "@/lib/dashboard-date";
import type { ReconciliationCycle } from "@/lib/reconciliation";
import { formatMoney } from "@/lib/reconciliation-format";

const initialState: ActionState = { status: "idle" };
const MODES = [
  ["CASH", "Cash"],
  ["UPI", "UPI"],
  ["BANK_TRANSFER", "Bank"],
  ["CHEQUE", "Cheque"],
] as const;

// Amount and how it was paid. Everything else has a sensible answer and waits under "More".
export type CashDue = Pick<ReconciliationCycle, "vehicleId" | "vehicleName" | "cycleDate" | "cashSaleAmount" | "paymentsReceived" | "balance">;

export function CashSalePaymentDialog({ open, dbConnected, cycle, receivedOn, onClose }: { open: boolean; dbConnected: boolean; cycle: CashDue; receivedOn?: string; onClose: () => void }) {
  const [state, action, pending] = useActionState(recordCashSalePayment, initialState);
  const outstanding = Number(cycle.balance);
  const [amount, setAmount] = useState(outstanding > 0 ? outstanding.toFixed(2).replace(/\.00$/, "") : "");
  const [more, setMore] = useState(false);
  const close = useCallback(() => onClose(), [onClose]);

  useEffect(() => {
    if (open && state.status === "success") close();
  }, [close, open, state.status]);

  return (
    <Dialog
      open={open}
      onClose={close}
      title={`Cash from ${cycle.vehicleName}`}
      description={`${shortDate(cycle.cycleDate)} · cash sale ${formatMoney(cycle.cashSaleAmount)}, ${formatMoney(cycle.paymentsReceived)} already handed in`}
      footer={null}
    >
      <form action={action} className="space-y-4">
        <input type="hidden" name="vehicleId" value={cycle.vehicleId} />
        <input type="hidden" name="cycleDate" value={cycle.cycleDate} />
        <FormInput label="Amount" name="amount" type="number" min="0" step="0.01" autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} className="h-12 text-xl font-semibold tabular-nums" />
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-xs font-medium text-text-secondary">Paid by</legend>
          <div className="flex flex-wrap gap-2">
            {MODES.map(([value, label]) => (
              <label key={value} className="cursor-pointer">
                <input type="radio" name="mode" value={value} defaultChecked={value === "CASH"} className="peer sr-only" />
                <span className="inline-flex h-10 items-center rounded-lg border border-surface-border-strong bg-surface px-4 text-sm font-medium text-text-secondary peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-accent-soft-text peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  {label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <button type="button" aria-expanded={more} onClick={() => setMore((value) => !value)} className="text-sm font-medium text-accent underline-offset-2 hover:underline">
          {more ? "Less" : "More: date, reference, note"}
        </button>
        {/* Kept in the form while closed, so their usual answers are still sent. */}
        <div className={more ? "grid gap-4 md:grid-cols-2" : "hidden"}>
          <FormInput label="Received on" name="paymentDate" type="date" defaultValue={receivedOn ?? todayInIndia()} />
          <SelectInput label="Status" name="status" defaultValue="VERIFIED" options={[{ value: "VERIFIED", label: "Verified" }, { value: "PENDING", label: "Not verified yet" }]} />
          <FormInput label="Reference no." name="referenceNo" placeholder="Optional" />
          <FormInput label="Notes" name="notes" placeholder="Optional" />
        </div>
        {state.status === "error" && state.message ? <p role="alert" className="text-sm text-status-danger-text">{state.message}</p> : null}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-surface-border pt-4">
          <SecondaryButton type="button" onClick={close}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={pending || !dbConnected}>
            {pending ? "Recording..." : Number(amount) > 0 ? `Record ${formatMoney(amount)}` : "Record"}
          </PrimaryButton>
        </div>
      </form>
    </Dialog>
  );
}
