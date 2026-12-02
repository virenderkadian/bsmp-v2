"use client";

import Link from "next/link";
import { useState } from "react";
import { formatQuantity } from "@/app/dashboard-dialogs";
import { Panel } from "@/app/dashboard-ui";
import { formatMoney } from "@/app/format-money";
import { StatusBadge } from "@/components/admin/status-badge";
import type { DashboardProduct } from "@/lib/dashboard";
import { cashPosition, type VehicleRow } from "@/lib/dashboard-view";
import { cn } from "@/lib/utils";

const columns = "md:grid md:grid-cols-[1.4fr_.7fr_1fr_1fr_1fr_1fr_1.2fr] md:items-center md:gap-3";
const money = (value: number | null) => (value === null ? "–" : formatMoney(value));

// Routes, stock and cash of each vehicle in one place; a vehicle opens to show its routes.
export function DashboardVehicles({ rows, products, date }: { rows: VehicleRow[]; products: DashboardProduct[]; date: string }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (key: string) => {
    const next = new Set(open);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setOpen(next);
  };

  const cash = cashPosition(rows);
  const total = (pick: (row: VehicleRow) => number) => rows.reduce((sum, row) => sum + pick(row), 0);

  const quantityLine = (quantities: Record<string, number>) =>
    products
      .filter((product) => (quantities[product.id] ?? 0) !== 0)
      .map((product) => `${product.shortName ?? product.name} ${formatQuantity(quantities[product.id])}`)
      .join(" · ");

  return (
    <Panel title="Vehicles" hint="Routes, stock and cash in one place. Open a vehicle to see its routes">
      {rows.length === 0 ? (
        <p className="text-sm text-text-secondary">No active routes yet</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-surface-border tabular-nums">
          <div aria-hidden="true" className={cn("hidden bg-surface-muted px-4 py-2 text-xs font-medium text-text-secondary", columns)}>
            <span>Vehicle</span>
            <span>Routes</span>
            <span className="text-right">Delivered</span>
            <span className="text-right">Cash sale</span>
            <span className="text-right">Received</span>
            <span className="text-right">To hand in</span>
            <span>Status</span>
          </div>

          {rows.map((row) => {
            const expanded = open.has(row.key);
            const routes = `${row.savedCount} / ${row.routes.length}`;
            return (
              <div key={row.key} className="border-t border-surface-border [&:nth-child(2)]:border-t-0 md:[&:nth-child(2)]:border-t">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => toggle(row.key)}
                  className="block w-full px-4 py-3 text-left text-sm text-text-primary transition-colors hover:bg-surface-muted"
                >
                  <span className="flex flex-col gap-2 md:hidden">
                    <span className="flex items-center justify-between gap-3">
                      <span className="font-semibold">{row.name}</span>
                      <StatusBadge tone={row.status.tone}>{row.status.label}</StatusBadge>
                    </span>
                    <span className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-text-secondary">
                      <span>Routes {routes}</span>
                      <span>Delivered {formatMoney(row.delivered)}</span>
                      <span>To hand in {money(row.toHandIn)}</span>
                    </span>
                  </span>
                  <span className={cn("hidden", columns)}>
                    <span className="min-w-0 truncate font-semibold">{row.name}</span>
                    <span>{routes}</span>
                    <span className="text-right">{formatMoney(row.delivered)}</span>
                    <span className={cn("text-right", (row.cashSale ?? 0) < 0 && "text-status-danger-text")}>{money(row.cashSale)}</span>
                    <span className="text-right">{money(row.cashSale === null && row.received === 0 ? null : row.received)}</span>
                    <span className="text-right font-semibold">{money(row.toHandIn)}</span>
                    <span>
                      <StatusBadge tone={row.status.tone}>{row.status.label}</StatusBadge>
                    </span>
                  </span>
                </button>

                {expanded ? (
                  <ul className="flex flex-wrap gap-2 border-t border-surface-border bg-surface-muted px-4 py-3">
                    {row.routes.length === 0 ? <li className="text-xs text-text-secondary">No route is assigned to this vehicle</li> : null}
                    {row.routes.map((route) => (
                      <li key={route.routeId}>
                        <Link
                          href={`/daily-entry?routeId=${route.routeId}&entryDate=${date}`}
                          prefetch={false}
                          className="block rounded-md border border-surface-border bg-surface px-3 py-2 text-xs text-text-primary transition-colors hover:border-accent"
                        >
                          <span className="font-semibold">{route.routeName}</span>
                          <span className="text-text-secondary"> · {route.shift === "MORNING" ? "Morning" : "Evening"} · </span>
                          {route.saved ? (
                            <span className="font-medium">{formatMoney(route.amount)}</span>
                          ) : (
                            <span className="font-medium text-status-danger-text">Not entered</span>
                          )}
                          {route.saved ? (
                            <span className="mt-0.5 block text-text-secondary">{quantityLine(route.quantityByProduct) || "Nothing delivered"}</span>
                          ) : null}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}

          <div className="border-t border-surface-border-strong px-4 py-3 text-sm font-semibold text-text-primary">
            <p className="flex flex-wrap justify-between gap-x-3 gap-y-1 md:hidden">
              <span>All vehicles</span>
              <span>To hand in {money(cash.vehicles ? cash.toGo : null)}</span>
            </p>
            <div className={cn("hidden", columns)}>
              <span>All vehicles</span>
              <span>
                {total((row) => row.savedCount)} / {total((row) => row.routes.length)}
              </span>
              <span className="text-right">{formatMoney(total((row) => row.delivered))}</span>
              <span className="text-right">{money(cash.vehicles ? cash.sale : null)}</span>
              <span className="text-right">{money(cash.vehicles ? cash.received : null)}</span>
              <span className="text-right">{money(cash.vehicles ? cash.toGo : null)}</span>
              <span />
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}
