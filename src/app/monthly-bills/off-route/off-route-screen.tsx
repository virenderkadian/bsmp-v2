"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { setOffRouteBillStatus } from "@/app/monthly-bills/off-route/actions";
import { formatMoney } from "@/app/format-money";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import type { OffRouteDueRow } from "@/lib/off-route-dues";
import { cn } from "@/lib/utils";

const controlClass =
  "h-9 rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition-colors focus:border-accent";
const smallButton =
  "inline-flex h-8 items-center rounded-md border border-surface-border-strong bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:border-accent hover:bg-surface-muted";

function formatMonth(month: string) {
  return new Date(`${month}-01T00:00:00.000Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
}

// Customers on no route any more who still owe on their last bill. Their
// balance would otherwise sit on a locked bill nobody looks at, because no
// later bill carries it forward.
export function OffRouteDuesScreen({ rows, total, canChangeStatus }: { rows: OffRouteDueRow[]; total: number; canChangeStatus: boolean }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [pendingChange, setPendingChange] = useState<{ row: OffRouteDueRow; status: "GENERATED" | "LOCKED" } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(
      (row) =>
        row.customerName.toLowerCase().includes(needle) ||
        row.customerCode.toLowerCase().includes(needle) ||
        (row.area ?? "").toLowerCase().includes(needle) ||
        (row.mobile ?? "").includes(needle) ||
        row.routeLabel.toLowerCase().includes(needle),
    );
  }, [rows, query]);
  const shownTotal = shown.reduce((sum, row) => sum + row.outstanding, 0);

  const confirmChange = () => {
    if (!pendingChange) return;
    const { row, status } = pendingChange;
    startTransition(async () => {
      const result = await setOffRouteBillStatus({ billId: row.billId, status });
      setMessage({ ok: result.ok, text: result.ok ? `${row.customerName}: ${result.message}` : result.message });
      setPendingChange(null);
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-text-secondary">
        These customers are on no route this month or later, so no new bill will carry their balance forward. Their amount is shown on the dashboard and on the driver
        app dues screen of the vehicle that ran their last route.
      </p>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search name, code, area, mobile or route"
          aria-label="Search customers"
          className={cn(controlClass, "w-full max-w-md")}
        />
        <p className="text-right">
          <span className="block text-xs text-text-secondary">
            {shown.length} of {rows.length} customers · {query.trim() ? "owed in this view" : "total owed"}
          </span>
          <span className="text-xl font-semibold tabular-nums text-text-primary">{formatMoney(shownTotal)}</span>
          {query.trim() ? <span className="block text-xs text-text-muted">of {formatMoney(total)}</span> : null}
        </p>
      </div>

      {message ? (
        <p role="status" className={cn("rounded-md px-3 py-2 text-sm", message.ok ? "bg-status-success-bg text-status-success-text" : "bg-status-danger-bg text-status-danger-text")}>
          {message.text}
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-lg border border-surface-border bg-surface">
        {rows.length === 0 ? (
          <p className="py-16 text-center text-sm text-text-secondary">Every customer who left a route has settled up.</p>
        ) : shown.length === 0 ? (
          <p className="py-16 text-center text-sm text-text-secondary">No customers match this search.</p>
        ) : (
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-left text-xs text-text-secondary">
                <th className="border-b border-surface-border px-3 py-2.5 font-medium">Customer</th>
                <th className="border-b border-surface-border px-3 py-2.5 font-medium">Mobile</th>
                <th className="border-b border-surface-border px-3 py-2.5 font-medium">Last route</th>
                <th className="border-b border-surface-border px-3 py-2.5 font-medium">Last bill</th>
                <th className="border-b border-surface-border px-3 py-2.5 text-right font-medium">Owed</th>
                <th className="border-b border-surface-border px-3 py-2.5 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.customerId} className="hover:bg-surface-muted">
                  <td className="border-b border-surface-border px-3 py-2.5">
                    <Link href={`/customers/${row.customerId}`} className="font-medium text-text-primary hover:underline">
                      {row.customerName}
                    </Link>
                    <div className="text-xs text-text-secondary">
                      {row.customerCode}
                      {row.area ? ` · ${row.area}` : ""}
                      {!row.isActive ? <span className="ml-2 text-text-muted">Inactive</span> : null}
                    </div>
                  </td>
                  <td className="border-b border-surface-border px-3 py-2.5 tabular-nums text-text-primary">{row.mobile ?? "—"}</td>
                  <td className="border-b border-surface-border px-3 py-2.5 text-text-primary">
                    <div>{row.routeLabel}</div>
                    <div className="text-xs text-text-secondary">{row.vehicleLabel}</div>
                  </td>
                  <td className="border-b border-surface-border px-3 py-2.5">
                    <div className="text-text-primary">{formatMonth(row.billMonth)}</div>
                    <span
                      className={cn(
                        "mt-0.5 inline-block rounded px-1.5 py-0.5 text-xs font-medium",
                        row.billStatus === "LOCKED" ? "bg-surface-muted text-text-secondary" : "bg-status-info-bg text-status-info-text",
                      )}
                    >
                      {row.billStatus === "LOCKED" ? "Locked" : "Generated"}
                    </span>
                  </td>
                  <td className="border-b border-surface-border px-3 py-2.5 text-right font-medium tabular-nums text-text-primary">{formatMoney(row.outstanding)}</td>
                  <td className="border-b border-surface-border px-3 py-2.5">
                    <div className="flex justify-end gap-2">
                      <Link href={`/monthly-bills/${row.billId}`} className={smallButton}>
                        View bill
                      </Link>
                      {canChangeStatus ? (
                        <button
                          type="button"
                          className={smallButton}
                          onClick={() => setPendingChange({ row, status: row.billStatus === "LOCKED" ? "GENERATED" : "LOCKED" })}
                        >
                          {row.billStatus === "LOCKED" ? "Change to Generated" : "Lock"}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <ConfirmDialog
        open={pendingChange !== null}
        title={pendingChange?.status === "LOCKED" ? "Lock this bill?" : "Change this bill to Generated?"}
        description={
          pendingChange
            ? pendingChange.status === "LOCKED"
              ? `${pendingChange.row.customerName}'s ${formatMonth(pendingChange.row.billMonth)} bill will be locked with the payments received so far. It stays on this list while money is owed.`
              : `${pendingChange.row.customerName}'s ${formatMonth(pendingChange.row.billMonth)} bill will re-open and count every payment received since it was locked.`
            : undefined
        }
        confirmLabel={pendingChange?.status === "LOCKED" ? "Lock bill" : "Change to Generated"}
        pending={isPending}
        onClose={() => setPendingChange(null)}
        onSubmit={(event) => {
          event.preventDefault();
          confirmChange();
        }}
      />
    </div>
  );
}
