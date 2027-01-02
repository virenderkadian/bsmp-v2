"use client";

import Link from "next/link";
import { formatMoney } from "@/app/format-money";
import { groupByLastRoute } from "@/lib/billing-desk";
import type { OffRouteDueRow } from "@/lib/off-route-dues";
import { StatusBadge } from "./badges";
import { buttonClass, monthLabel } from "./ui";

// Customers on no route this month or later who still owe on their last bill,
// grouped under the route they were last on.
export function OffRouteList({
  rows,
  total,
  canChangeStatus,
  onChangeStatus,
}: {
  rows: OffRouteDueRow[];
  total: number;
  canChangeStatus: boolean;
  onChangeStatus: (row: OffRouteDueRow) => void;
}) {
  const groups = groupByLastRoute(rows);
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-surface-border px-3 py-2.5">
        <div>
          <h3 className="text-sm font-semibold text-text-primary">Not on any route</h3>
          <p className="text-xs text-text-secondary">On no route this month or later, so no new bill carries their balance.</p>
        </div>
        <div className="text-right">
          <div className="text-xs text-text-secondary">{rows.length} customers owe</div>
          <div className="text-lg font-semibold tabular-nums text-status-warning-text">{formatMoney(total)}</div>
        </div>
      </div>

      {groups.length === 0 ? <p className="py-16 text-center text-sm text-text-secondary">Every customer who left a route has settled up.</p> : null}

      {groups.map((group) => (
        <section key={group.label}>
          <h4 className="border-b border-surface-border bg-surface-muted px-3 py-1.5 text-xs font-semibold text-text-secondary">
            Last route: {group.label}
            <span className="font-normal">
              {" "}
              · {group.vehicle} · {group.rows.length} customers · {formatMoney(group.total)}
            </span>
          </h4>
          <ul className="divide-y divide-surface-border">
            {group.rows.map((row) => (
              <li key={row.customerId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <Link href={`/customers/${row.customerId}`} className="font-medium text-text-primary hover:underline">
                    {row.customerName}
                  </Link>
                  <div className="text-xs text-text-secondary">
                    {[row.customerCode, row.area, row.mobile || "no mobile", row.isActive ? "" : "inactive"].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-text-secondary">
                  {monthLabel(row.billMonth)} <StatusBadge status={row.billStatus} />
                </div>
                <div className="w-28 text-right font-semibold tabular-nums text-status-warning-text">{formatMoney(row.outstanding)}</div>
                <div className="flex gap-1.5">
                  <Link href={`/monthly-bills/${row.billId}`} className={buttonClass}>
                    View / print bill
                  </Link>
                  {canChangeStatus ? (
                    <button type="button" className={buttonClass} onClick={() => onChangeStatus(row)}>
                      {row.billStatus === "LOCKED" ? "Change to Generated" : "Lock"}
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
