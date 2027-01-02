"use client";

import { formatMoney } from "@/app/format-money";
import type { DeskBill, DeskBillStatus, DeskTotals } from "@/lib/billing-desk";
import { cn } from "@/lib/utils";
import { StatusBadge, StatusMenu, WhatsAppStatus } from "./badges";
import { buttonClass, closingTone, moneyButtonClass } from "./ui";

export type BillListProps = {
  bills: DeskBill[];
  totals: DeskTotals;
  // Shown beside each customer when the list spans several routes.
  routeCodeOf?: (routeId: string) => string;
  selected: Set<string>;
  openBillId: string | null;
  canChangeStatus: boolean;
  menuFor: string | null;
  onToggle: (billId: string) => void;
  onToggleAll: () => void;
  onOpen: (billId: string) => void;
  onPrint: (bill: DeskBill) => void;
  onMenu: (billId: string | null) => void;
  onStatus: (bill: DeskBill, status: DeskBillStatus) => void;
};

// The bills in view: a table on wide screens, cards on phones.
export function BillList(props: BillListProps) {
  return (
    <>
      <BillTable {...props} />
      <BillCards {...props} />
    </>
  );
}

const th = "border-b border-surface-border px-2 py-2 font-medium";
const tf = "border-t border-surface-border-strong px-2 py-2";

function customerMeta(bill: DeskBill, routeCode?: string) {
  return [bill.customerCode, bill.area, routeCode, bill.mobile || "no mobile"].filter(Boolean).join(" · ");
}

function BillTable({ bills, totals, routeCodeOf, selected, openBillId, canChangeStatus, menuFor, onToggle, onToggleAll, onOpen, onPrint, onMenu, onStatus }: BillListProps) {
  const allSelected = bills.length > 0 && bills.every((bill) => selected.has(bill.id));
  return (
    <div className="hidden max-h-[70vh] overflow-auto md:block">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-10 bg-surface-muted text-left text-xs text-text-secondary">
          <tr>
            <th className={cn(th, "w-8 px-3")}>
              <input type="checkbox" checked={allSelected} onChange={onToggleAll} aria-label="Select all shown" className="h-4 w-4 accent-[var(--accent)]" />
            </th>
            <th className={th}>Stop · customer</th>
            <th className={cn(th, "text-right")}>Opening</th>
            <th className={cn(th, "text-right")}>Delivered</th>
            <th className={cn(th, "text-right")}>Received</th>
            <th className={cn(th, "text-right")}>Closing</th>
            <th className={th}>Bill</th>
            <th className={th}>WhatsApp</th>
            <th className={th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {bills.map((bill) => {
            const td = cn("border-b border-surface-border px-2 py-2 align-top", bill.id === openBillId && "bg-accent-soft");
            return (
              <tr key={bill.id} className="hover:bg-surface-muted">
                <td className={cn(td, "px-3")}>
                  <input type="checkbox" checked={selected.has(bill.id)} onChange={() => onToggle(bill.id)} aria-label={`Select ${bill.customerName}`} className="h-4 w-4 accent-[var(--accent)]" />
                </td>
                <td className={cn(td, "min-w-40")}>
                  <button type="button" onClick={() => onOpen(bill.id)} className="text-left font-medium text-text-primary hover:underline">
                    <span className="mr-1 font-normal tabular-nums text-text-muted">{bill.stop ?? "—"}.</span>
                    {bill.customerName}
                  </button>
                  <div className="text-xs text-text-secondary">{customerMeta(bill, routeCodeOf?.(bill.routeId))}</div>
                </td>
                <td className={cn(td, "text-right tabular-nums text-text-secondary")}>{formatMoney(bill.openingBalance)}</td>
                <td className={cn(td, "text-right tabular-nums")}>{formatMoney(bill.deliveryAmount)}</td>
                <td className={cn(td, "text-right tabular-nums text-status-success-text")}>{formatMoney(bill.paymentAmount)}</td>
                <td className={cn(td, "text-right font-semibold tabular-nums", closingTone(bill.closingBalance))}>{formatMoney(bill.closingBalance)}</td>
                <td className={td}>
                  <StatusMenu
                    bill={bill}
                    canChange={canChangeStatus}
                    open={menuFor === bill.id}
                    onToggle={() => onMenu(menuFor === bill.id ? null : bill.id)}
                    onPick={(status) => onStatus(bill, status)}
                  />
                </td>
                <td className={td}>
                  <WhatsAppStatus whatsApp={bill.whatsApp} />
                </td>
                <td className={cn(td, "whitespace-nowrap pr-3 text-right")}>
                  <div className="flex justify-end gap-1">
                    <button type="button" className={cn(buttonClass, "px-2")} onClick={() => onOpen(bill.id)}>
                      View
                    </button>
                    <button type="button" className={cn(buttonClass, "px-2")} onClick={() => onPrint(bill)}>
                      Print
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="bg-surface-muted text-sm font-semibold">
          <tr>
            <td className={cn(tf, "px-3")} colSpan={2}>
              {totals.count} bills
            </td>
            <td className={cn(tf, "text-right tabular-nums")}>{formatMoney(totals.openingBalance)}</td>
            <td className={cn(tf, "text-right tabular-nums")}>{formatMoney(totals.deliveryAmount)}</td>
            <td className={cn(tf, "text-right tabular-nums text-status-success-text")}>{formatMoney(totals.paymentAmount)}</td>
            <td className={cn(tf, "text-right tabular-nums")}>{formatMoney(totals.closingBalance)}</td>
            <td className={tf} colSpan={3} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function BillCards({ bills, totals, routeCodeOf, selected, openBillId, onToggle, onOpen, onPrint }: BillListProps) {
  return (
    <ul className="divide-y divide-surface-border md:hidden">
      {bills.map((bill) => (
        <li key={bill.id} className={cn("p-3", bill.id === openBillId && "bg-accent-soft")}>
          <div className="flex items-start gap-2">
            <input type="checkbox" checked={selected.has(bill.id)} onChange={() => onToggle(bill.id)} aria-label={`Select ${bill.customerName}`} className="mt-1 h-5 w-5 accent-[var(--accent)]" />
            <button type="button" onClick={() => onOpen(bill.id)} className="min-w-0 flex-1 text-left">
              <div className="text-sm font-semibold text-text-primary">
                <span className="font-medium text-text-muted">{bill.stop ?? "—"}.</span> {bill.customerName}
              </div>
              <div className="text-xs text-text-secondary">{customerMeta(bill, routeCodeOf?.(bill.routeId))}</div>
            </button>
            <div className="text-right">
              <div className={cn("text-base font-semibold tabular-nums", closingTone(bill.closingBalance))}>{formatMoney(bill.closingBalance)}</div>
              <div className="text-xs text-text-secondary">closing</div>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 pl-7">
            <StatusBadge status={bill.status} />
            <WhatsAppStatus whatsApp={bill.whatsApp} inline />
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 pl-7">
            <button type="button" className={cn(buttonClass, "h-10")} onClick={() => onOpen(bill.id)}>
              View
            </button>
            <button type="button" className={cn(buttonClass, "h-10")} onClick={() => onPrint(bill)}>
              Print
            </button>
            <button type="button" className={cn(moneyButtonClass, "h-10")} onClick={() => onOpen(bill.id)}>
              Payment
            </button>
          </div>
        </li>
      ))}
      <li className="flex justify-between bg-surface-muted p-3 text-sm font-semibold">
        <span>{totals.count} bills</span>
        <span className="tabular-nums">{formatMoney(totals.closingBalance)}</span>
      </li>
    </ul>
  );
}
