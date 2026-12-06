"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import {
  cancelCashSalePayment,
  updateCashSalePayment,
} from "@/app/reconciliation/actions";
import { CashSalePaymentDialog } from "@/app/reconciliation/cash-sale-payment-dialog";
import { addDays, shortDate } from "@/app/reconciliation/shared";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { Dialog } from "@/components/admin/dialog";
import { EmptyState } from "@/components/admin/empty-state";
import { useLoadingBar } from "@/components/admin/loading-bar";
import { FormInput } from "@/components/admin/form-input";
import { KeyboardForm } from "@/components/admin/keyboard-form";
import { SelectInput } from "@/components/admin/select-input";
import { StatusBadge } from "@/components/admin/status-badge";
import { Toast } from "@/components/admin/toast";
import { todayInIndia } from "@/lib/dashboard-date";
import type { CashReportPayload } from "@/lib/reconciliation";
import { formatMoney as money, formatQty as qty } from "@/lib/reconciliation-format";
import { cn } from "@/lib/utils";

const modeLabels: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
};

function modeLabel(mode: string) {
  return modeLabels[mode] ?? mode;
}

function statusLabel(status: string) {
  return status.charAt(0) + status.slice(1).toLowerCase();
}

function statusTone(status: string) {
  if (status === "VERIFIED") {
    return "success" as const;
  }

  return status === "CANCELLED" ? ("danger" as const) : ("warning" as const);
}

const initialState = { status: "idle" as const };
const textButton = "text-sm font-medium text-accent underline-offset-2 hover:underline";

// What a vehicle sold for cash over a range, and what its driver still owes.
//
// Read-only for everything derived — stock and deliveries are entered on the
// per-cycle screen and in Daily Entry. The single action here is recording
// money handed in, which is what makes "owes" fall.
export function CashReportScreen({ payload }: { payload: CashReportPayload }) {
  const [depositDate, setDepositDate] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [editState, editAction, editPending] = useActionState(updateCashSalePayment, initialState);
  const [cancelState, cancelAction, cancelPending] = useActionState(cancelCashSalePayment, initialState);
  const { navigate, setBusy } = useLoadingBar();
  const busy = editPending || cancelPending;

  // A save is a wait too, so the bar covers it as well as navigation. The
  // button keeps its own spinner: the bar says the page is working, the
  // spinner says this click registered.
  useEffect(() => {
    setBusy(busy);
  }, [busy, setBusy]);

  // Close whichever dialog just succeeded. Keyed on the message so a second
  // save of the same kind is handled again rather than swallowed.
  const successKey = [editState, cancelState]
    .map((entry) => (entry.status === "success" ? entry.message : ""))
    .join("|");
  const [handledSuccessKey, setHandledSuccessKey] = useState(successKey);

  if (successKey !== handledSuccessKey) {
    setHandledSuccessKey(successKey);
    setEditingId(null);
    setCancellingId(null);
  }

  if (!payload.dbConnected) {
    return <EmptyState message={payload.error ?? "Unable to load the cash report."} />;
  }

  if (payload.vehicles.length === 0) {
    return <EmptyState message="No active vehicle in this city." />;
  }

  const productName = (id: string) =>
    payload.products.find((product) => product.id === id)?.name ?? id;
  const owed = Number(payload.totals.owed);
  const depositDay = payload.days.find((day) => day.date === depositDate);
  const editing = payload.deposits.find((deposit) => deposit.id === editingId);
  const cancelling = payload.deposits.find((deposit) => deposit.id === cancellingId);
  const successMessage = [editState, cancelState].find(
    (entry) => entry.status === "success" && entry.message,
  )?.message;

  return (
    <div className="space-y-5">
      <form
        className="flex flex-wrap items-end gap-3"
        onChange={(event) => {
          // Loads as soon as any field changes — no separate button. Client-
          // side so the loading bar can show: this query scans a month of
          // deliveries and is the slowest wait on the screen, and a native
          // form post would unload the document and take the bar with it.
          const data = new FormData(event.currentTarget);
          const params = new URLSearchParams({
            tab: "cash-report",
            vehicleId: String(data.get("vehicleId") ?? ""),
            from: String(data.get("from") ?? ""),
            to: String(data.get("to") ?? ""),
          });
          navigate(`/reconciliation?${params.toString()}`);
        }}
        onSubmit={(event) => event.preventDefault()}
      >
        <SelectInput
          label="Vehicle"
          name="vehicleId"
          defaultValue={payload.selectedVehicleId}
          options={payload.vehicles.map((vehicle) => ({
            value: vehicle.id,
            label: `${vehicle.code} - ${vehicle.name}`,
          }))}
          className="h-10 w-64 max-w-full rounded-md bg-surface text-sm"
        />
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-text-secondary">From</span>
          <input
            type="date"
            name="from"
            defaultValue={payload.from}
            className="h-10 rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition focus:border-accent"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-text-secondary">To</span>
          <input
            type="date"
            name="to"
            defaultValue={payload.to}
            className="h-10 rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition focus:border-accent"
          />
        </label>
      </form>

      <div className="flex flex-wrap gap-2">
        {[
          ["7 days", addDays(todayInIndia(), -6)],
          ["30 days", addDays(todayInIndia(), -29)],
          ["This month", `${todayInIndia().slice(0, 7)}-01`],
        ].map(([label, from]) => (
          <SecondaryButton
            key={label}
            type="button"
            aria-pressed={payload.from === from && payload.to === todayInIndia()}
            onClick={() => navigate(`/reconciliation?${new URLSearchParams({ tab: "cash-report", vehicleId: payload.selectedVehicleId, from, to: todayInIndia() })}`)}
            className="h-8 aria-pressed:border-accent aria-pressed:text-accent-soft-text"
          >
            {label}
          </SecondaryButton>
        ))}
      </div>

      {/* The point of the page: what is still to be collected. */}
      <header className="flex flex-col gap-1">
        <p className="text-xs text-text-secondary">{shortDate(payload.from)} to {shortDate(payload.to)}</p>
        <h2 className={cn("text-3xl font-semibold tabular-nums", owed > 0 ? "text-status-danger-text" : "text-text-primary")}>
          {owed > 0 ? `Driver owes ${money(payload.totals.owed)}` : owed < 0 ? `${money(-owed)} handed in extra` : "Nothing owed"}
        </h2>
        <p className="text-sm tabular-nums text-text-secondary">
          Cash sale {money(payload.totals.totalCash)} − handed in {money(payload.totals.totalDeposited)}
        </p>
      </header>

      {/* Says what the figures are built from. During migration a range can be
          only partly recorded, and a total that does not say so invites being
          read as complete. */}
      {payload.totals.daysMissingStock > 0 ? (
        <p className="rounded-md bg-status-warning-bg px-4 py-3 text-sm text-text-primary">
          <strong className="font-semibold">
            {payload.totals.daysRecorded} of {payload.totals.daysRecorded + payload.totals.daysMissingStock} days have stock recorded.
          </strong>{" "}
          The rest cannot be priced, so they stay out of the cash sale.
        </p>
      ) : null}

      <section className="overflow-x-auto rounded-lg border border-surface-border bg-surface">
        <table className="w-full min-w-[560px] text-sm tabular-nums">
          <thead className="text-xs text-text-secondary">
            <tr>
              <th className="px-4 py-3 text-left font-medium">Day</th>
              <th className="px-4 py-3 text-right font-medium">Cash sale</th>
              <th className="px-4 py-3 text-right font-medium">Handed in</th>
              <th className="px-4 py-3 text-right font-medium">Still owed</th>
              <th aria-label="Action" className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {[...payload.days].reverse().map((day) => {
              const sale = day.products.reduce((sum, product) => sum + Number(product.cashAmount), 0);
              const pendingAmount = Number(day.pending);
              return (
                <tr key={day.date} className="border-t border-surface-border">
                  <td className="px-4 py-3 font-medium text-text-primary">{shortDate(day.date)}</td>
                  <td className="px-4 py-3 text-right text-text-primary">{day.stockRecorded ? money(sale) : "–"}</td>
                  <td className="px-4 py-3 text-right text-text-primary">{Number(day.deposited) > 0 ? money(day.deposited) : "–"}</td>
                  <td className={cn("px-4 py-3 text-right font-semibold", day.stockRecorded && pendingAmount > 0 ? "text-status-danger-text" : "text-text-primary")}>
                    {day.stockRecorded ? money(day.pending) : "–"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {day.stockRecorded ? (
                      pendingAmount > 0 ? (
                        <button type="button" onClick={() => setDepositDate(day.date)} className={textButton}>Record cash</button>
                      ) : (
                        <StatusBadge tone="success">Settled</StatusBadge>
                      )
                    ) : (
                      <span className="inline-flex flex-wrap items-center justify-end gap-3">
                        <StatusBadge tone="warning">Stock not recorded</StatusBadge>
                        <Link href={`/reconciliation?cycleDate=${day.date}&view=entry&step=given&vehicle=${payload.selectedVehicleId}`} prefetch={false} className={textButton}>
                          Add
                        </Link>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <details className="rounded-lg border border-surface-border bg-surface">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-text-primary">By product</summary>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm tabular-nums">
            <thead className="text-xs text-text-secondary">
              <tr>
                {["Product", "Taken", "Delivered", "Returned", "Cash sale", "Value"].map((heading, index) => (
                  <th key={heading} className={cn("px-4 py-2 font-medium", index ? "text-right" : "text-left")}>{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {payload.totals.products.map((product) => (
                <tr key={product.productId} className="border-t border-surface-border">
                  <td className="px-4 py-2 font-medium text-text-primary">{productName(product.productId)}</td>
                  <td className="px-4 py-2 text-right">{qty(product.taken)}</td>
                  <td className="px-4 py-2 text-right">{qty(product.distributed)}</td>
                  <td className="px-4 py-2 text-right">{qty(product.returned)}</td>
                  <td className="px-4 py-2 text-right font-semibold">{qty(product.cashQty)}</td>
                  <td className="px-4 py-2 text-right font-semibold">{money(product.cashAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {/* Every deposit in the range, so a wrong figure can be found and put
          right. Cancelled rows stay visible: the trail should show that money
          was recorded and then withdrawn, not that it never existed. */}
      <details className="rounded-lg border border-surface-border bg-surface">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-text-primary">Deposits ({payload.deposits.length})</summary>
        <div className="flex justify-end border-t border-surface-border px-4 py-3">
          <SecondaryButton
            type="button"
            onClick={() => setDepositDate(payload.to)}
            className="h-9 px-3 text-sm font-medium"
          >
            Record a deposit
          </SecondaryButton>
        </div>
        {payload.deposits.length === 0 ? (
          <p className="px-4 py-6 text-sm text-text-secondary">
            No deposit recorded in this range.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-surface-muted text-xs text-text-secondary">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Collected on</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-4 py-2.5 text-left font-medium">Mode</th>
                  <th className="px-4 py-2.5 text-left font-medium">Reference</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {payload.deposits.map((deposit) => (
                  <tr key={deposit.id} className={cn(deposit.status === "CANCELLED" && "opacity-60")}>
                    <td className="px-4 py-2 font-medium text-text-primary">{deposit.cycleDate}</td>
                    <td
                      className={cn(
                        "px-4 py-2 text-right tabular-nums",
                        deposit.status === "CANCELLED" ? "line-through" : "font-semibold",
                      )}
                    >
                      {money(deposit.amount)}
                    </td>
                    <td className="px-4 py-2 text-text-secondary">{modeLabel(deposit.mode)}</td>
                    <td className="px-4 py-2 text-text-secondary">{deposit.referenceNo || "—"}</td>
                    <td className="px-4 py-2">
                      <StatusBadge tone={statusTone(deposit.status)}>
                        {statusLabel(deposit.status)}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-3">
                        <button
                          type="button"
                          onClick={() => setEditingId(deposit.id)}
                          className="text-xs font-semibold text-accent underline underline-offset-2"
                        >
                          Edit
                        </button>
                        {deposit.status === "CANCELLED" ? null : (
                          <button
                            type="button"
                            onClick={() => setCancellingId(deposit.id)}
                            className="text-xs font-semibold text-status-danger-text underline underline-offset-2"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>

      {depositDay ? (
        <CashSalePaymentDialog
          key={depositDay.date}
          open
          dbConnected={payload.dbConnected}
          receivedOn={depositDay.date}
          cycle={{
            vehicleId: payload.selectedVehicleId,
            vehicleName: payload.vehicles.find((vehicle) => vehicle.id === payload.selectedVehicleId)?.name ?? "vehicle",
            cycleDate: depositDay.date,
            cashSaleAmount: String(depositDay.products.reduce((sum, product) => sum + Number(product.cashAmount), 0)),
            paymentsReceived: depositDay.deposited,
            balance: depositDay.stockRecorded ? depositDay.pending : "0",
          }}
          onClose={() => setDepositDate(null)}
        />
      ) : null}

      <Dialog
        open={editing !== undefined}
        onClose={() => setEditingId(null)}
        title="Edit deposit"
        description="Correcting what was recorded. The change is kept in the activity trail with the old figure alongside the new one."
        footer={null}
      >
        {editing ? (
          <KeyboardForm action={editAction} className="space-y-4" key={editing.id}>
            <input type="hidden" name="id" value={editing.id} readOnly />
            <div className="grid gap-4 md:grid-cols-2">
              <FormInput
                label="Amount"
                name="amount"
                type="number"
                step="0.01"
                defaultValue={editing.amount}
                autoFocus
              />
              <FormInput
                label="Collected on"
                name="paymentDate"
                type="date"
                defaultValue={editing.paymentDate}
              />
              <SelectInput
                label="Mode"
                name="mode"
                defaultValue={editing.mode}
                options={[
                  { value: "CASH", label: "Cash" },
                  { value: "UPI", label: "UPI" },
                  { value: "BANK_TRANSFER", label: "Bank transfer" },
                  { value: "CHEQUE", label: "Cheque" },
                ]}
                className="h-10 rounded-md bg-surface text-sm"
              />
              <SelectInput
                label="Status"
                name="status"
                defaultValue={editing.status}
                options={[
                  { value: "VERIFIED", label: "Verified" },
                  { value: "PENDING", label: "Pending" },
                  { value: "CANCELLED", label: "Cancelled" },
                ]}
                className="h-10 rounded-md bg-surface text-sm"
              />
              <FormInput
                label="Reference"
                name="referenceNo"
                defaultValue={editing.referenceNo}
                placeholder="Optional"
              />
            </div>
            <p className="text-xs text-text-secondary">
              Recorded against {editing.cycleDate}. Only verified deposits reduce what the driver
              owes.
            </p>
            {editState.status === "error" && editState.message ? (
              <p className="text-sm text-status-danger-text">{editState.message}</p>
            ) : null}
            <div className="flex justify-end gap-3 border-t border-surface-border pt-4">
              <SecondaryButton type="button" onClick={() => setEditingId(null)}>
                Cancel
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={busy}>
                {editPending ? "Saving..." : "Save changes"}
              </PrimaryButton>
            </div>
          </KeyboardForm>
        ) : null}
      </Dialog>

      <Dialog
        open={cancelling !== undefined}
        onClose={() => setCancellingId(null)}
        title="Cancel this deposit?"
        description="The row stays on record marked cancelled, and stops counting towards what has been deposited."
        footer={null}
      >
        {cancelling ? (
          <form action={cancelAction} className="space-y-4">
            <input type="hidden" name="id" value={cancelling.id} readOnly />
            <p className="text-sm text-text-primary">
              {money(cancelling.amount)} recorded against {cancelling.cycleDate}
              {cancelling.referenceNo ? ` (${cancelling.referenceNo})` : ""}.
            </p>
            <p className="text-sm text-text-secondary">
              What the driver owes will go up by this amount.
            </p>
            {cancelState.status === "error" && cancelState.message ? (
              <p className="text-sm text-status-danger-text">{cancelState.message}</p>
            ) : null}
            <div className="flex justify-end gap-3 border-t border-surface-border pt-4">
              <SecondaryButton type="button" onClick={() => setCancellingId(null)}>
                Keep it
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={busy}>
                {cancelPending ? "Cancelling..." : "Cancel deposit"}
              </PrimaryButton>
            </div>
          </form>
        ) : null}
      </Dialog>

      {successMessage ? <Toast tone="success">{successMessage}</Toast> : null}
    </div>
  );
}
