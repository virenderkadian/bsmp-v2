"use client";

import { matchesDeskFilters, type DeskBill, type DeskBillStatus, type DeskFilters } from "@/lib/billing-desk";
import { cn } from "@/lib/utils";
import { buttonClass, chipClass, STATUS_LABEL, WHATSAPP } from "./ui";

const STATUS_CHIPS = ["", "DRAFT", "GENERATED", "LOCKED"] as const;
const WHATSAPP_CHIPS = ["", "SENT", "FAILED", "QUEUED", "NOT_SENT", "PRINT"] as const;

// Bill status and WhatsApp chips with live counts, plus a minimum closing box.
// Each count is what the list would show with that chip picked.
export function BillFilters({ bills, filters, onChange }: { bills: DeskBill[]; filters: DeskFilters; onChange: (filters: DeskFilters) => void }) {
  const countWith = (change: Partial<DeskFilters>) => bills.filter((bill) => matchesDeskFilters(bill, { ...filters, ...change })).length;

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-surface-border px-3 py-2 text-xs">
      <span className="text-text-secondary">Bill</span>
      {STATUS_CHIPS.map((status) => (
        <button key={status || "all"} type="button" aria-pressed={filters.status === status} className={chipClass(filters.status === status)} onClick={() => onChange({ ...filters, status })}>
          {status ? STATUS_LABEL[status] : "All"} <span className="opacity-70">{countWith({ status })}</span>
        </button>
      ))}
      <span className="ml-2 text-text-secondary">WhatsApp</span>
      {WHATSAPP_CHIPS.map((state) => (
        <button key={state || "all"} type="button" aria-pressed={filters.whatsApp === state} className={chipClass(filters.whatsApp === state)} onClick={() => onChange({ ...filters, whatsApp: state })}>
          {state === "" ? "All" : state === "PRINT" ? "Needs printed bill" : WHATSAPP[state].label} <span className="opacity-70">{countWith({ whatsApp: state })}</span>
        </button>
      ))}
      <label className="ml-auto flex items-center gap-1 text-text-secondary">
        Closing ≥ ₹
        <input
          value={filters.minClosing}
          onChange={(event) => onChange({ ...filters, minClosing: event.target.value })}
          inputMode="decimal"
          aria-label="Minimum closing balance"
          className="h-8 w-20 rounded-md border border-surface-border-strong bg-surface px-2 text-xs text-text-primary outline-none focus:border-accent"
        />
      </label>
    </div>
  );
}

// Shown while bills are ticked: print them together, or (admins) change
// their status.
export function SelectionBar({
  count,
  canPrint,
  canChangeStatus,
  onPrint,
  onStatus,
  onClear,
}: {
  count: number;
  canPrint: boolean;
  canChangeStatus: boolean;
  onPrint: () => void;
  onStatus: (status: DeskBillStatus) => void;
  onClear: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-surface-border bg-accent-soft px-3 py-2 text-sm text-accent-soft-text">
      <span className="font-semibold">{count} selected</span>
      <button type="button" className={buttonClass} disabled={!canPrint} title={canPrint ? undefined : "Pick bills from one route to print them together"} onClick={onPrint}>
        Print bills
      </button>
      {canChangeStatus ? (
        <>
          <span className="ml-1 text-xs">Change status to</span>
          {(Object.keys(STATUS_LABEL) as DeskBillStatus[]).map((status) => (
            <button key={status} type="button" className={buttonClass} onClick={() => onStatus(status)}>
              {STATUS_LABEL[status]}
            </button>
          ))}
        </>
      ) : null}
      <button type="button" className={cn("ml-auto text-xs hover:underline")} onClick={onClear}>
        Clear
      </button>
    </div>
  );
}
