"use client";

import { formatMoney } from "@/app/format-money";
import type { DeskTotals, RouteSummary } from "@/lib/billing-desk";
import type { DeskRoute } from "@/lib/billing-desk-data";
import { cn } from "@/lib/utils";
import { buttonClass, routeLabel, routeMeta } from "./ui";

const th = "border-b border-surface-border px-2 py-2 font-medium";
const td = "border-b border-surface-border px-2 py-2";
const tf = "border-t border-surface-border-strong px-2 py-2";

// Every route's month at a glance: a table on wide screens, cards on phones.
export function RouteSummaryView({
  summaries,
  routes,
  totals,
  onOpen,
  onPrintSummary,
  onPrintBills,
}: {
  summaries: RouteSummary[];
  routes: Map<string, DeskRoute>;
  totals: DeskTotals;
  onOpen: (routeId: string) => void;
  onPrintSummary: (routeId: string) => void;
  onPrintBills: (routeId: string) => void;
}) {
  if (summaries.length === 0) {
    return <p className="py-16 text-center text-sm text-text-secondary">No bills for this month yet. Generate them on Monthly Bills.</p>;
  }

  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead className="bg-surface-muted text-left text-xs text-text-secondary">
            <tr>
              <th className={cn(th, "px-3")}>Route</th>
              <th className={cn(th, "text-right")}>Bills</th>
              <th className={cn(th, "text-right")}>Opening</th>
              <th className={cn(th, "text-right")}>Delivered</th>
              <th className={cn(th, "text-right")}>Received</th>
              <th className={cn(th, "text-right")}>Closing</th>
              <th className={th}>WhatsApp</th>
              <th className={th}>Print</th>
            </tr>
          </thead>
          <tbody>
            {summaries.map((summary) => {
              const route = routes.get(summary.routeId);
              return (
                <tr key={summary.routeId} className="hover:bg-surface-muted">
                  <td className={cn(td, "px-3")}>
                    <button type="button" onClick={() => onOpen(summary.routeId)} className="text-left font-medium text-accent hover:underline">
                      {routeLabel(route)}
                    </button>
                    {route ? <div className="text-xs text-text-secondary">{routeMeta(route)}</div> : null}
                  </td>
                  <td className={cn(td, "whitespace-nowrap text-right tabular-nums")}>
                    {summary.bills.length} <span className="text-xs text-text-secondary">({summary.counts.LOCKED} locked)</span>
                  </td>
                  <td className={cn(td, "text-right tabular-nums text-text-secondary")}>{formatMoney(summary.totals.openingBalance)}</td>
                  <td className={cn(td, "text-right tabular-nums")}>{formatMoney(summary.totals.deliveryAmount)}</td>
                  <td className={cn(td, "text-right tabular-nums text-status-success-text")}>{formatMoney(summary.totals.paymentAmount)}</td>
                  <td className={cn(td, "text-right font-semibold tabular-nums")}>{formatMoney(summary.totals.closingBalance)}</td>
                  <td className={cn(td, "whitespace-nowrap text-xs")}>
                    <WhatsAppSummary sent={summary.counts.sent} toPrint={summary.counts.toPrint} />
                  </td>
                  <td className={td}>
                    <div className="flex gap-1.5">
                      <button type="button" className={buttonClass} onClick={() => onPrintSummary(summary.routeId)}>
                        Summary
                      </button>
                      <button type="button" className={buttonClass} onClick={() => onPrintBills(summary.routeId)}>
                        All bills
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-surface-muted font-semibold">
            <tr>
              <td className={cn(tf, "px-3")}>All routes</td>
              <td className={cn(tf, "text-right tabular-nums")}>{totals.count}</td>
              <td className={cn(tf, "text-right tabular-nums")}>{formatMoney(totals.openingBalance)}</td>
              <td className={cn(tf, "text-right tabular-nums")}>{formatMoney(totals.deliveryAmount)}</td>
              <td className={cn(tf, "text-right tabular-nums text-status-success-text")}>{formatMoney(totals.paymentAmount)}</td>
              <td className={cn(tf, "text-right tabular-nums")}>{formatMoney(totals.closingBalance)}</td>
              <td className={tf} colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>

      <ul className="divide-y divide-surface-border md:hidden">
        {summaries.map((summary) => {
          const route = routes.get(summary.routeId);
          return (
            <li key={summary.routeId} className="p-3">
              <button type="button" onClick={() => onOpen(summary.routeId)} className="block w-full text-left">
                <div className="flex justify-between gap-2 text-sm font-semibold text-text-primary">
                  <span>{routeLabel(route)}</span>
                  <span className="tabular-nums">{formatMoney(summary.totals.closingBalance)}</span>
                </div>
                <div className="text-xs text-text-secondary">
                  {route ? `${routeMeta(route)} · ` : ""}
                  {summary.bills.length} bills · {summary.counts.LOCKED} locked
                </div>
                <div className="mt-1 text-xs">
                  <WhatsAppSummary sent={summary.counts.sent} toPrint={summary.counts.toPrint} />
                </div>
              </button>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" className={cn(buttonClass, "h-10")} onClick={() => onPrintSummary(summary.routeId)}>
                  Print summary
                </button>
                <button type="button" className={cn(buttonClass, "h-10")} onClick={() => onPrintBills(summary.routeId)}>
                  Print all bills
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function WhatsAppSummary({ sent, toPrint }: { sent: number; toPrint: number }) {
  return (
    <>
      <span className="text-status-success-text">{sent} sent</span>
      {toPrint > 0 ? <span className="text-status-warning-text"> · {toPrint} to print</span> : null}
    </>
  );
}
