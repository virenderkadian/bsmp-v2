"use client";

import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { addDays, dateInputClass, shortDate, stockInputClass } from "@/app/reconciliation/shared";
import { useStockDrafts, type StockField, type StockRef } from "@/app/reconciliation/use-stock-drafts";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { EmptyState } from "@/components/admin/empty-state";
import { useLoadingBar } from "@/components/admin/loading-bar";
import { SelectInput } from "@/components/admin/select-input";
import type { StockRangePayload } from "@/lib/reconciliation";
import { cn } from "@/lib/utils";

// Catching up on one vehicle's missed days. Saved days open with their figures; only what is
// changed is saved.
export function MissedDays({ payload }: { payload: StockRangePayload }) {
  const { navigate, isLoading } = useLoadingBar();
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const savedRows = new Map(payload.saved.map((row) => [`${row.date}|${row.productId}`, row]));
  const drafts = useStockDrafts((ref) => savedRows.get(`${ref.cycleDate}|${ref.productId}`)?.[ref.field] ?? "");

  if (!payload.dbConnected || payload.vehicles.length === 0 || payload.products.length === 0) {
    return <EmptyState message={payload.error ?? "There is nothing to enter: check that this city has a vehicle and a product included in reconciliation."} />;
  }

  const days: string[] = [];
  for (let date = payload.from; date <= payload.to; date = addDays(date, 1)) days.push(date);
  const href = (next: { vehicleId?: string; from?: string; to?: string }) =>
    `/reconciliation?${new URLSearchParams({ view: "missed", vehicleId: payload.vehicleId, from: payload.from, to: payload.to, ...next }).toString()}`;
  const leave = (target: string) => (drafts.changes.length > 0 ? setLeaveTo(target) : navigate(target));
  const changedDays = new Set(drafts.changes.map((change) => change.ref.cycleDate)).size;
  const columns = { "--columns": `84px repeat(${payload.products.length * 2}, minmax(76px,1fr))` } as CSSProperties;
  const fields: StockField[] = ["given", "returned"];

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    const boxes = [...event.currentTarget.querySelectorAll<HTMLInputElement>("input")];
    boxes[boxes.indexOf(event.target) + 1]?.focus();
  };

  return (
    <div className={cn("flex flex-col gap-4 transition-opacity", isLoading && "opacity-60")}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SelectInput
          label="Vehicle"
          value={payload.vehicleId}
          onChange={(event) => leave(href({ vehicleId: event.target.value }))}
          options={payload.vehicles.map((vehicle) => ({ value: vehicle.id, label: vehicle.name }))}
          className="w-56"
        />
        <div className="flex flex-wrap items-end gap-2">
          {(["from", "to"] as const).map((edge) => (
            <label key={edge} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-text-secondary">{edge === "from" ? "From" : "To"}</span>
              <input type="date" name={edge} value={payload[edge]} onChange={(event) => event.target.value && leave(href({ [edge]: event.target.value }))} className={dateInputClass} />
            </label>
          ))}
        </div>
      </div>
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-text-primary">Missed days</h2>
        <p className="text-sm text-text-secondary">Only what you change is saved. Saved days keep their figures and their rate. Each date is the morning the cycle closes</p>
      </header>

      <section style={columns} onKeyDown={onKeyDown} className="overflow-x-auto rounded-lg border border-surface-border bg-surface">
        <div style={{ minWidth: 116 + payload.products.length * 2 * 84 }}>
          <div className="grid grid-cols-(--columns) gap-2 px-4 pt-3 text-sm font-semibold text-text-primary">
            <span />
            {payload.products.map((product) => <span key={product.id} className="col-span-2 text-center">{product.name}</span>)}
          </div>
          <div className="grid grid-cols-(--columns) gap-2 px-4 pb-2 pt-1 text-xs font-medium text-text-secondary">
            <span>Day</span>
            {payload.products.flatMap((product) => fields.map((field) => (
              <span key={`${product.id}-${field}`} className="text-right">{field === "given" ? "Given" : "Returned"}</span>
            )))}
          </div>
          {days.map((date) => (
            <div key={date} data-day={date} className="grid grid-cols-(--columns) items-center gap-2 border-t border-surface-border px-4 py-2">
              <span>
                <span className="block text-sm font-semibold text-text-primary">{shortDate(date)}</span>
                {payload.saved.some((row) => row.date === date) ? null : <span className="block text-xs text-status-warning-text">Missing</span>}
              </span>
              {payload.products.flatMap((product) => fields.map((field) => {
                const ref: StockRef = { vehicleId: payload.vehicleId, cycleDate: date, productId: product.id, field };
                return (
                  <input
                    key={`${product.id}-${field}`}
                    inputMode="decimal"
                    aria-label={`${shortDate(date)} ${product.name} ${field}`}
                    aria-invalid={drafts.isInvalid(ref)}
                    value={drafts.valueOf(ref)}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => {
                      setSaved(false);
                      drafts.set(ref, event.target.value);
                    }}
                    onBlur={() => drafts.settle(ref)}
                    className={cn(stockInputClass, drafts.isChanged(ref) && "border-accent", drafts.isInvalid(ref) && "border-status-danger-text")}
                  />
                );
              }))}
            </div>
          ))}
        </div>
      </section>

      {drafts.error ? <p role="alert" className="text-sm text-status-danger-text">{drafts.error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm text-text-secondary">
          {saved ? "Saved" : changedDays ? `${changedDays} ${changedDays === 1 ? "day" : "days"} changed` : "Nothing changed"}
        </p>
        <div className="flex gap-2">
          <SecondaryButton type="button" onClick={() => leave(`/reconciliation?cycleDate=${payload.to}`)}>Back to the day</SecondaryButton>
          <PrimaryButton type="button" onClick={() => drafts.save(() => setSaved(true))} disabled={drafts.pending || drafts.changes.length === 0}>
            {drafts.pending ? "Saving..." : "Save"}
          </PrimaryButton>
        </div>
      </div>

      <ConfirmDialog
        open={leaveTo !== null}
        title="Leave without saving?"
        description="The figures you have typed here will be lost."
        confirmLabel="Leave"
        cancelLabel="Stay"
        onClose={() => setLeaveTo(null)}
        onSubmit={(event) => {
          event.preventDefault();
          const target = leaveTo!;
          setLeaveTo(null);
          drafts.clear();
          navigate(target);
        }}
      />
    </div>
  );
}
