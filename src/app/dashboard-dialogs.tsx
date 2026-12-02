"use client";

import { formatMoney } from "@/app/format-money";
import { Dialog } from "@/components/admin/dialog";
import type { DashboardPayload, ProductBreakdownRow } from "@/lib/dashboard";
import type { VehicleRow } from "@/lib/dashboard-view";
import { cn } from "@/lib/utils";

// The detail behind the dashboard's figures, opened over it.

export function formatQuantity(value: string | number) {
  return Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

function ProductBreakdown({ rows, emptyMessage }: { rows: ProductBreakdownRow[]; emptyMessage: string }) {
  if (rows.length === 0) {
    return <p className="py-6 text-center text-sm text-text-secondary">{emptyMessage}</p>;
  }
  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-surface-border text-left text-xs text-text-secondary">
          <th className="py-2 pr-3 font-medium">Product</th>
          <th className="py-2 pr-3 text-right font-medium">Quantity</th>
          <th className="py-2 text-right font-medium">Amount</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.productId} className="border-b border-surface-border last:border-0">
            <td className="py-2 pr-3 font-medium text-text-primary">{row.name}</td>
            <td className="py-2 pr-3 text-right tabular-nums text-text-primary">
              {formatQuantity(row.quantity)} {row.unit}
            </td>
            <td className="py-2 text-right tabular-nums text-text-primary">{formatMoney(row.amount)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="border-t border-surface-border-strong">
          <td className="py-2 pr-3 font-semibold text-text-primary" colSpan={2}>
            Total
          </td>
          <td className="py-2 text-right font-semibold tabular-nums text-text-primary">{formatMoney(total)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

export function DeliveredDialog({ date, rows, onClose }: { date: string; rows: ProductBreakdownRow[]; onClose: () => void }) {
  return (
    <Dialog open title="Delivered" description={`Quantity delivered per product on ${date}, at the rates used on each delivery.`} onClose={onClose}>
      <ProductBreakdown rows={rows} emptyMessage="Nothing was delivered on this date." />
    </Dialog>
  );
}

export function CashSaleDialog({ payload, onClose }: { payload: DashboardPayload; onClose: () => void }) {
  const products = payload.reconciliationProducts;
  return (
    <Dialog open title="Cash sale" description={`Leftover milk sold for cash on ${payload.today}, across reconciled vehicles.`} onClose={onClose}>
      <ProductBreakdown rows={payload.cashSaleByProduct} emptyMessage="No leftover on a reconciled vehicle for this date." />
      {payload.vehicleCashSaleSummary.length > 0 ? (
        <div className="mt-5 overflow-x-auto">
          <h3 className="text-sm font-semibold text-text-primary">By vehicle</h3>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="border-b border-surface-border text-left text-xs text-text-secondary">
                <th className="py-2 pr-3 font-medium">Vehicle</th>
                {products.map((product) => (
                  <th key={product.id} className="py-2 pr-3 text-right font-medium">
                    {product.name} ({product.unit})
                  </th>
                ))}
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {payload.vehicleCashSaleSummary.map((vehicle) => (
                <tr key={vehicle.vehicleId} className="border-b border-surface-border last:border-0">
                  <td className="py-2 pr-3 font-medium text-text-primary">{vehicle.vehicleName}</td>
                  {products.map((product) => (
                    <td key={product.id} className="py-2 pr-3 text-right tabular-nums text-text-primary">
                      {formatQuantity(vehicle.quantityByProduct[product.id] ?? 0)}
                    </td>
                  ))}
                  <td className="py-2 text-right tabular-nums text-text-primary">{formatMoney(vehicle.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Dialog>
  );
}

export function CashPositionDialog({ date, rows, onClose }: { date: string; rows: VehicleRow[]; onClose: () => void }) {
  const vehicles = rows.filter((row) => row.vehicleId);
  return (
    <Dialog
      open
      title="Vehicle cash position"
      description={`Cash sale less payments received for each vehicle's cycle of ${date}. A positive balance is cash not yet handed in.`}
      onClose={onClose}
    >
      {vehicles.length === 0 ? (
        <p className="py-6 text-center text-sm text-text-secondary">No vehicles to show.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-surface-border text-left text-xs text-text-secondary">
              <th className="py-2 pr-3 font-medium">Vehicle</th>
              <th className="py-2 pr-3 text-right font-medium">Cash sale</th>
              <th className="py-2 pr-3 text-right font-medium">Received</th>
              <th className="py-2 text-right font-medium">Balance</th>
            </tr>
          </thead>
          <tbody>
            {vehicles.map((row) => (
              <tr key={row.key} className="border-b border-surface-border last:border-0">
                <td className="py-2 pr-3 font-medium text-text-primary">{row.name}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-text-primary">
                  {row.cashSale === null ? <span className="text-text-secondary">Not reconciled</span> : formatMoney(row.cashSale)}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums text-text-primary">{formatMoney(row.received)}</td>
                <td className={cn("py-2 text-right font-medium tabular-nums", row.toHandIn ? "text-status-warning-text" : "text-text-secondary")}>
                  {row.toHandIn === null ? "–" : formatMoney(row.toHandIn)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}
