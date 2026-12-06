"use client";

import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { addDays, dateInputClass, formatDate, Segmented, stockInputClass } from "@/app/reconciliation/shared";
import { useStockDrafts, type StockField, type StockRef } from "@/app/reconciliation/use-stock-drafts";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { EmptyState } from "@/components/admin/empty-state";
import { useLoadingBar } from "@/components/admin/loading-bar";
import type { ReconciliationCycle, ReconciliationPayload } from "@/lib/reconciliation";
import { formatMoney, formatQty } from "@/lib/reconciliation-format";
import { cycleState, matchVehicle, previewCashSale, previewLine } from "@/lib/stock-entry-math";
import { cn } from "@/lib/utils";

export type EntryMode = "sheet" | "fast";

function savedText(cycle: ReconciliationCycle | undefined, productId: string, field: StockField) {
  const line = cycle?.products.find((entry) => entry.productId === productId);
  if (!line?.stockSaved) return "";
  return String(Number(line[field]));
}

// Enter walks the boxes in reading order; after the last one it reaches Save.
function nextOnEnter(event: KeyboardEvent<HTMLElement>, done: () => void) {
  if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement) || !event.target.dataset.cell) return;
  event.preventDefault();
  const boxes = [...event.currentTarget.querySelectorAll<HTMLInputElement>("input[data-cell]")].filter((box) => box.offsetParent !== null);
  const next = boxes[boxes.indexOf(event.target) + 1];
  if (next) next.focus();
  else done();
}

// The stock form: every vehicle on one sheet, or one at a time by keyboard in fast entry. Empty
// boxes are not saved, and saved figures that are not touched are not sent.
export function StockSheet({ payload, initialStep, initialMode, focusVehicleId }: { payload: ReconciliationPayload; initialStep: StockField; initialMode: EntryMode; focusVehicleId?: string }) {
  const { navigate, isLoading } = useLoadingBar();
  const [step, setStep] = useState<StockField>(initialStep);
  const [mode, setMode] = useState<EntryMode>(initialMode);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [phoneIndex, setPhoneIndex] = useState(() => Math.max(0, payload.cycles.findIndex((cycle) => cycle.vehicleId === focusVehicleId)));
  const [query, setQuery] = useState("");
  const saveButton = useRef<HTMLButtonElement>(null);
  const vehicleBox = useRef<HTMLInputElement>(null);

  const byVehicle = new Map(payload.cycles.map((cycle) => [cycle.vehicleId, cycle]));
  const drafts = useStockDrafts((ref) => savedText(byVehicle.get(ref.vehicleId), ref.productId, ref.field));
  const products = payload.reconciliationProducts;
  const eveningDate = addDays(payload.cycleDate, -1);
  const changedVehicles = new Set(drafts.changes.map((change) => change.ref.vehicleId));
  const dayHref = `/reconciliation?cycleDate=${payload.cycleDate}`;

  if (products.length === 0 || payload.cycles.length === 0) {
    return <EmptyState message={payload.error ?? "There is nothing to enter: check that this city has a vehicle and a product included in reconciliation."} />;
  }

  const refFor = (vehicleId: string, productId: string, field: StockField = step): StockRef => ({ vehicleId, cycleDate: payload.cycleDate, productId, field });
  const typedFor = (vehicleId: string) => (productId: string) => ({
    given: drafts.typed(refFor(vehicleId, productId, "given")),
    returned: drafts.typed(refFor(vehicleId, productId, "returned")),
  });
  const leave = (href: string) => (drafts.changes.length > 0 ? setLeaveTo(href) : navigate(href));
  const goToDate = (value: string) => {
    if (!value) return;
    const cycleDate = step === "given" ? addDays(value, 1) : value;
    leave(`/reconciliation?cycleDate=${cycleDate}&view=entry&step=${step}&mode=${mode}`);
  };

  const save = () => {
    const onPhone = window.matchMedia("(max-width: 767px)").matches;
    drafts.save(() => {
      setSaved(true);
      setQuery("");
      // On a phone the sheet is walked vehicle by vehicle, so saving moves on rather than out.
      if (onPhone && phoneIndex < payload.cycles.length - 1) setPhoneIndex(phoneIndex + 1);
      else navigate(dayHref);
    });
  };

  const box = (cycle: ReconciliationCycle, productId: string, productName: string, autoFocus: boolean) => {
    const ref = refFor(cycle.vehicleId, productId);
    const line = cycle.products.find((entry) => entry.productId === productId)!;
    const now = previewLine(line, typedFor(cycle.vehicleId)(productId));
    const short = step === "returned" && now.stockSaved && now.leftover < 0;
    const before = savedText(cycle, productId, step);
    return (
      <>
        <input
          data-cell="stock"
          autoFocus={autoFocus}
          inputMode="decimal"
          aria-label={`${cycle.vehicleName} ${productName} ${step}`}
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
        <span className={cn("min-h-4 text-right text-xs", short || drafts.isInvalid(ref) ? "font-medium text-status-danger-text" : "text-text-secondary")}>
          {drafts.isInvalid(ref) ? "Not a quantity" : short ? `${formatQty(-now.leftover)} ${line.unit} short` : drafts.isChanged(ref) && before ? `was ${formatQty(before)}` : ""}
        </span>
      </>
    );
  };

  const cashSale = (cycle: ReconciliationCycle) => {
    const value = previewCashSale(cycle, typedFor(cycle.vehicleId));
    return value === null || cycleState(cycle).kind === "route-missing" ? "–" : formatMoney(Math.round(value * 100) / 100);
  };
  const waiting = (cycle: ReconciliationCycle) => {
    const state = cycleState({ ...cycle, hasStockEntry: true });
    return step === "returned" && state.kind === "route-missing" ? `${state.routeName} not entered` : "";
  };

  const columns = `minmax(130px,1.2fr) repeat(${products.length}, minmax(96px,1fr))${step === "returned" ? " minmax(100px,1fr)" : ""}`;
  const gridStyle = { "--columns": columns } as CSSProperties;
  const matched = matchVehicle(query, payload.cycles.map((cycle) => ({ code: cycle.vehicleCode, name: cycle.vehicleName, id: cycle.vehicleId })));
  const fastCycle = matched ? byVehicle.get(matched.id) : undefined;
  const ready = payload.cycles.filter((cycle) => products.some((product) => drafts.isChanged(refFor(cycle.vehicleId, product.id))));
  const keepRow = () => {
    if (!fastCycle) return;
    setQuery("");
    vehicleBox.current?.focus();
  };

  return (
    <div className={cn("flex flex-col gap-4 transition-opacity", isLoading && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Which stock"
          options={[{ key: "given", label: "Evening: given" }, { key: "returned", label: "Morning: returned" }]}
          value={step}
          onChange={setStep}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Entry mode" options={[{ key: "sheet", label: "Sheet" }, { key: "fast", label: "Fast entry" }]} value={mode} onChange={setMode} />
          <input type="date" aria-label={step === "given" ? "Evening date" : "Morning date"} value={step === "given" ? eveningDate : payload.cycleDate} onChange={(event) => goToDate(event.target.value)} className={dateInputClass} />
        </div>
      </div>
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-text-primary">
          {step === "given" ? `Given on the evening of ${formatDate(eveningDate)}` : `Returned on the morning of ${formatDate(payload.cycleDate)}`}
        </h2>
        <p className="text-sm text-text-secondary">
          {mode === "sheet"
            ? "Type a figure and press Enter for the next box. Empty boxes are not saved"
            : "Type the vehicle, press Enter, then Enter through each product. The last Enter keeps the row and returns to the vehicle box"}
        </p>
      </header>

      {mode === "sheet" ? (
        <section style={gridStyle} onKeyDown={(event) => nextOnEnter(event, () => saveButton.current?.focus())} className="overflow-x-auto rounded-lg border border-surface-border bg-surface">
          <div className="flex items-center justify-between gap-2 border-b border-surface-border p-3 md:hidden">
            <SecondaryButton type="button" disabled={phoneIndex === 0} onClick={() => setPhoneIndex(phoneIndex - 1)}>Previous</SecondaryButton>
            <span className="text-xs text-text-secondary">{phoneIndex + 1} of {payload.cycles.length}</span>
            <SecondaryButton type="button" disabled={phoneIndex === payload.cycles.length - 1} onClick={() => setPhoneIndex(phoneIndex + 1)}>Next</SecondaryButton>
          </div>
          <div className="hidden gap-3 px-4 py-3 text-xs font-medium text-text-secondary md:grid md:grid-cols-(--columns)">
            <span>Vehicle</span>
            {products.map((product) => <span key={product.id} className="text-right">{product.name} ({product.unit})</span>)}
            {step === "returned" ? <span className="text-right">Cash sale</span> : null}
          </div>
          {payload.cycles.map((cycle, index) => (
            <div key={`${cycle.vehicleId}-${step}`} className={cn("grid-cols-1 gap-3 px-4 py-3 md:grid md:grid-cols-(--columns) md:items-start md:border-t md:border-surface-border", index === phoneIndex ? "grid" : "hidden")}>
              <span className="min-w-0 md:pt-2">
                <span className="block truncate text-sm font-semibold text-text-primary">{cycle.vehicleName}</span>
                <span className="block truncate text-xs text-status-warning-text">{waiting(cycle)}</span>
              </span>
              {products.map((product, productIndex) => (
                <label key={product.id} className="flex flex-col gap-1">
                  <span className="text-xs text-text-secondary md:hidden">{product.name} ({product.unit})</span>
                  {box(cycle, product.id, product.name, productIndex === 0 && (focusVehicleId ? cycle.vehicleId === focusVehicleId : index === 0))}
                </label>
              ))}
              {step === "returned" ? (
                <span className="flex justify-between text-sm font-semibold tabular-nums text-text-primary md:justify-end md:pt-2">
                  <span className="font-normal text-text-secondary md:hidden">Cash sale</span>
                  {cashSale(cycle)}
                </span>
              ) : null}
            </div>
          ))}
        </section>
      ) : (
        <>
          <section
            onKeyDown={(event) => nextOnEnter(event, keepRow)}
            className="grid gap-3 rounded-lg border border-surface-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <label className="flex flex-col gap-1">
              <span className="text-xs text-text-secondary">Vehicle</span>
              <input
                ref={vehicleBox}
                data-cell="vehicle"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Number, code or name"
                className={cn(stockInputClass, "text-left")}
              />
              <span className="min-h-4 text-xs text-text-secondary">{fastCycle ? fastCycle.vehicleName : query ? "No single match yet" : ""}</span>
            </label>
            {fastCycle
              ? products.map((product) => (
                  <label key={`${fastCycle.vehicleId}-${product.id}-${step}`} className="flex flex-col gap-1">
                    <span className="text-xs text-text-secondary">{product.name} ({product.unit})</span>
                    {box(fastCycle, product.id, product.name, false)}
                  </label>
                ))
              : null}
          </section>
          <section className="overflow-x-auto rounded-lg border border-surface-border bg-surface">
            <p className="px-4 py-3 text-xs font-medium text-text-secondary">Ready to save</p>
            {ready.length === 0 ? <p className="border-t border-surface-border px-4 py-6 text-center text-sm text-text-secondary">Nothing typed yet</p> : null}
            {ready.map((cycle) => (
              <div key={cycle.vehicleId} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-surface-border px-4 py-2 text-sm">
                <span className="w-40 truncate font-semibold text-text-primary">{cycle.vehicleName}</span>
                <span className="min-w-0 flex-1 tabular-nums text-text-secondary">
                  {products.map((product) => `${product.name} ${drafts.valueOf(refFor(cycle.vehicleId, product.id)) || "–"}`).join(" · ")}
                </span>
                <button type="button" onClick={() => setQuery(cycle.vehicleCode)} className="text-xs font-medium text-accent underline-offset-2 hover:underline">Edit</button>
              </div>
            ))}
          </section>
        </>
      )}

      {drafts.error || payload.error ? <p role="alert" className="text-sm text-status-danger-text">{drafts.error || payload.error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm text-text-secondary">
          {saved ? "Saved" : changedVehicles.size ? `${changedVehicles.size} ${changedVehicles.size === 1 ? "vehicle" : "vehicles"} to save` : "Nothing changed"}
        </p>
        <div className="flex gap-2">
          <SecondaryButton type="button" onClick={() => leave(dayHref)}>Back to the day</SecondaryButton>
          <PrimaryButton ref={saveButton} type="button" onClick={save} disabled={drafts.pending || drafts.changes.length === 0 || !payload.dbConnected}>
            {drafts.pending ? "Saving..." : mode === "fast" ? `Save all (${ready.length})` : "Save"}
          </PrimaryButton>
        </div>
      </div>

      <ConfirmDialog
        open={leaveTo !== null}
        title="Leave without saving?"
        description="The figures you have typed on this sheet will be lost."
        confirmLabel="Leave"
        cancelLabel="Stay"
        onClose={() => setLeaveTo(null)}
        onSubmit={(event) => {
          event.preventDefault();
          const href = leaveTo!;
          setLeaveTo(null);
          drafts.clear();
          navigate(href);
        }}
      />
    </div>
  );
}
