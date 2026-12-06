"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveStockCells } from "@/app/reconciliation/actions";
import { CashSalePaymentDialog } from "@/app/reconciliation/cash-sale-payment-dialog";
import { shortDate } from "@/app/reconciliation/shared";
import type { StockField } from "@/app/reconciliation/use-stock-drafts";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { EmptyState } from "@/components/admin/empty-state";
import { useLoadingBar } from "@/components/admin/loading-bar";
import { StatusBadge } from "@/components/admin/status-badge";
import type { ReconciliationCycle, ReconciliationPayload } from "@/lib/reconciliation";
import { formatMoney, formatQty } from "@/lib/reconciliation-format";
import { buildVehicleShareMessage, buildWhatsAppShareUrl } from "@/lib/reconciliation-share";
import { cycleState, daySummary, isCycleReconciled, parseStockQty, previewCashSale, previewLine } from "@/lib/stock-entry-math";
import { cn } from "@/lib/utils";

type Line = ReconciliationCycle["products"][number];

const linkButton =
  "inline-flex h-10 items-center justify-center rounded-lg border border-surface-border-strong bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:border-accent hover:bg-surface-muted";
const columns = "md:grid-cols-[minmax(0,1.4fr)_repeat(5,minmax(0,1fr))]";

function entryHref(cycle: ReconciliationCycle, step: "given" | "returned") {
  return `/reconciliation?cycleDate=${cycle.cycleDate}&view=entry&step=${step}&vehicle=${cycle.vehicleId}`;
}

// A saved figure that turns into a box when clicked. Enter saves that one figure, Escape and
// clicking away leave it as it was.
function Figure({ label, shown, initial, editing, text, pending, onStart, onType, onSave, onCancel }: {
  label: string;
  shown: string;
  initial: string;
  editing: boolean;
  text: string;
  pending: boolean;
  onStart: (initial: string) => void;
  onType: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  if (!editing) {
    return (
      <button
        type="button"
        aria-label={`Change ${label}`}
        onClick={() => onStart(initial)}
        className="h-9 w-full max-w-28 cursor-text rounded-md border border-dashed border-surface-border-strong bg-surface px-2 text-right text-sm tabular-nums text-text-primary transition-colors hover:border-accent"
      >
        {shown}
      </button>
    );
  }
  return (
    <input
      autoFocus
      aria-label={label}
      inputMode="decimal"
      value={text}
      readOnly={pending}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => onType(event.target.value)}
      onBlur={() => (pending ? undefined : onCancel())}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onSave();
        }
        if (event.key === "Escape") onCancel();
      }}
      className="h-9 w-full max-w-28 rounded-md border-2 border-accent bg-surface px-2 text-right text-sm font-semibold tabular-nums text-text-primary outline-none"
    />
  );
}

function VehicleDetail({ cycle, shareTemplate, onRecordCash }: { cycle: ReconciliationCycle; shareTemplate: string; onRecordCash: () => void }) {
  const [editing, setEditing] = useState<{ productId: string; field: StockField; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  const typedFor = (productId: string) => {
    if (editing?.productId !== productId) return {};
    const value = parseStockQty(editing.text);
    return typeof value === "number" ? { [editing.field]: value } : {};
  };
  const cancel = () => {
    setEditing(null);
    setError("");
  };
  const save = (line: Line) => {
    if (!editing) return;
    const value = parseStockQty(editing.text);
    if (value === null) return cancel();
    if (value === "invalid") return setError("Enter a quantity of 0 or more, with up to 3 decimals.");
    if (line.stockSaved && Number(line[editing.field]) === value) return cancel();
    startTransition(async () => {
      const result = await saveStockCells([{ vehicleId: cycle.vehicleId, cycleDate: cycle.cycleDate, productId: line.productId, [editing.field]: value }]);
      if (result.status === "success") cancel();
      else setError(result.message ?? "Could not save. Please try again.");
    });
  };

  const figure = (line: Line, field: StockField) => {
    const known = line.stockSaved;
    const isEditing = editing?.productId === line.productId && editing.field === field;
    return (
      <div className="flex flex-col items-end gap-1">
        <Figure
          label={`${line.productName} ${field}`}
          shown={known ? `${formatQty(line[field])} ${line.unit}` : "–"}
          initial={known ? String(Number(line[field])) : ""}
          editing={isEditing}
          text={isEditing ? editing.text : ""}
          pending={pending}
          onStart={(initial) => {
            setError("");
            setEditing({ productId: line.productId, field, text: initial });
          }}
          onType={(text) => setEditing({ productId: line.productId, field, text })}
          onSave={() => save(line)}
          onCancel={cancel}
        />
        {isEditing && known ? <span className="text-xs text-text-secondary">was {formatQty(line[field])} {line.unit}</span> : null}
      </div>
    );
  };

  const split = (line: Line) => {
    const parts = [
      Number(line.eveningDelivered) ? `${formatQty(line.eveningDelivered)} evening` : "",
      Number(line.morningDelivered) ? `${formatQty(line.morningDelivered)} morning` : "",
    ].filter(Boolean);
    const routes = [...line.eveningByRoute, ...line.morningByRoute];
    return { text: parts.join(" · "), title: routes.map((route) => `${route.routeName} ${formatQty(route.quantity)}`).join(" · ") };
  };

  const preview = editing ? previewCashSale(cycle, typedFor) : null;

  return (
    <div className="border-t border-surface-border bg-surface-muted px-4 py-3">
      <div className={cn("hidden gap-3 pb-2 text-xs font-medium text-text-secondary md:grid", columns)}>
        {["Product", "Given", "Delivered", "Returned", "Cash sale", "Value"].map((heading, index) => (
          <span key={heading} className={index ? "text-right" : ""}>{heading}</span>
        ))}
      </div>
      {cycle.products.map((line) => {
        const now = previewLine(line, typedFor(line.productId));
        const changed = editing?.productId === line.productId && now.leftover !== Number(line.leftover);
        const delivered = split(line);
        const priced = now.stockSaved;
        const label = (text: string) => <span className="text-xs text-text-secondary md:hidden">{text}</span>;
        return (
          <div key={line.productId} data-product={line.productName} className={cn("grid grid-cols-2 items-start gap-3 border-t border-surface-border py-3 text-sm tabular-nums", columns)}>
            <span className="col-span-2 font-medium text-text-primary md:col-span-1 md:pt-2">{line.productName}</span>
            <div className="flex flex-col items-end gap-1">{label("Given")}{figure(line, "given")}</div>
            <div className="flex flex-col items-end gap-1 md:pt-2" title={delivered.title || undefined}>
              {label("Delivered")}
              <span className="text-text-primary">{formatQty(Number(line.eveningDelivered) + Number(line.morningDelivered))} {line.unit}</span>
              <span className="text-xs text-text-secondary">{delivered.text}</span>
            </div>
            <div className="flex flex-col items-end gap-1">{label("Returned")}{figure(line, "returned")}</div>
            <div className="flex flex-col items-end gap-1 md:pt-2">
              {label("Cash sale")}
              <span className={cn("font-semibold", priced && now.leftover < 0 ? "text-status-danger-text" : "text-text-primary")}>
                {priced ? `${formatQty(now.leftover)} ${line.unit}` : "–"}
              </span>
              {changed && line.stockSaved ? <span className="text-xs text-text-secondary">was {formatQty(line.leftover)}</span> : null}
            </div>
            <div className="col-start-2 flex flex-col items-end gap-1 md:col-start-auto md:pt-2">
              {label("Value")}
              <span className={cn("font-semibold", priced && now.value < 0 ? "text-status-danger-text" : "text-text-primary")}>{priced ? formatMoney(now.value) : "–"}</span>
            </div>
          </div>
        );
      })}
      {error ? <p role="alert" className="pb-2 text-sm text-status-danger-text">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-border pt-3">
        <p className="text-xs text-text-secondary">
          {editing
            ? `Enter saves, Escape leaves it as it was${preview === null ? "" : ` · cash sale would be ${formatMoney(preview)}`}`
            : "Click a given or returned figure to change it"}
        </p>
        <div className="flex flex-wrap gap-2">
          <a href={buildWhatsAppShareUrl(buildVehicleShareMessage(cycle, shareTemplate))} target="_blank" rel="noopener noreferrer" className={linkButton}>
            Share on WhatsApp
          </a>
          {/* The row's own button already says this while cash is due. */}
          {cycleState(cycle).kind === "collect" ? null : <SecondaryButton type="button" onClick={onRecordCash}>Record cash</SecondaryButton>}
        </div>
      </div>
    </div>
  );
}

function VehicleRow({ cycle, open, onToggle, onRecordCash, shareTemplate }: { cycle: ReconciliationCycle; open: boolean; onToggle: () => void; onRecordCash: () => void; shareTemplate: string }) {
  const state = cycleState(cycle);
  const known = isCycleReconciled(cycle);
  const handedIn = `${formatMoney(cycle.paymentsReceived)} handed in`;
  const short = cycle.products.find((line) => Number(line.leftover) < 0);

  const view: { tone: "success" | "warning" | "danger"; badge: string; note: string; action: React.ReactNode } = (() => {
    const link = (href: string, text: string) => <Link href={href} prefetch={false} className={cn(linkButton, "w-full md:w-auto")}>{text}</Link>;
    switch (state.kind) {
      case "no-stock":
        return { tone: "warning", badge: "Stock not entered", note: "Nothing entered for this cycle", action: link(entryHref(cycle, "given"), "Enter stock") };
      case "route-missing":
        return {
          tone: "warning",
          badge: state.count > 1 ? `${state.count} routes not entered` : `${state.routeName} not entered`,
          note: "Cash sale waits for the route",
          action: link(`/daily-entry?routeId=${state.routeId}&entryDate=${state.entryDate}`, "Enter route"),
        };
      case "no-routes":
        return { tone: "warning", badge: "No route", note: "No route is assigned to this vehicle", action: null };
      case "collect":
        return { tone: "warning", badge: `${formatMoney(state.amount)} to collect`, note: handedIn, action: <PrimaryButton type="button" onClick={onRecordCash} className="w-full md:w-auto">Record cash</PrimaryButton> };
      case "shortage":
        return {
          tone: "danger",
          badge: "Shortage",
          note: short ? `${formatQty(-Number(short.leftover))} ${short.unit} of ${short.productName} unaccounted` : handedIn,
          action: <SecondaryButton type="button" onClick={onToggle} className="w-full md:w-auto">Check figures</SecondaryButton>,
        };
      default:
        return { tone: "success", badge: "Done", note: handedIn, action: null };
    }
  })();

  return (
    <li id={`vehicle-${cycle.vehicleId}`} className="scroll-mt-24 border-t border-surface-border first:border-t-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_150px]">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-w-0 items-center gap-3 text-left text-sm font-semibold text-text-primary">
          <span aria-hidden="true" className="w-3 shrink-0 text-text-secondary">{open ? "−" : "+"}</span>
          <span className="truncate">{cycle.vehicleName}</span>
        </button>
        <span className="justify-self-end md:justify-self-start"><StatusBadge tone={view.tone}>{view.badge}</StatusBadge></span>
        <span className="col-span-2 flex items-baseline justify-between gap-3 tabular-nums md:col-span-1 md:flex-col md:items-end md:gap-0">
          <span className={cn("order-2 text-sm font-semibold md:order-1", known && Number(cycle.cashSaleAmount) < 0 ? "text-status-danger-text" : "text-text-primary")}>
            {known ? formatMoney(cycle.cashSaleAmount) : "–"}
          </span>
          <span className="order-1 text-xs text-text-secondary md:order-2 md:text-right">{view.note}</span>
        </span>
        <span className="col-span-2 flex justify-end md:col-span-1">{view.action}</span>
      </div>
      {open ? <VehicleDetail cycle={cycle} shareTemplate={shareTemplate} onRecordCash={onRecordCash} /> : null}
    </li>
  );
}

export function ReconciliationScreen({
  payload,
  shareTemplate,
  payVehicleId,
}: {
  payload: ReconciliationPayload;
  shareTemplate: string;
  // Arriving from the dashboard's "Record payment", that vehicle's cash dialog is open.
  payVehicleId?: string;
}) {
  const { isLoading } = useLoadingBar();
  const [openIds, setOpenIds] = useState<Set<string>>(new Set(payVehicleId ? [payVehicleId] : []));
  const [paymentVehicleId, setPaymentVehicleId] = useState<string | null>(payVehicleId ?? null);
  const opened = useRef(false);

  // A link to one vehicle (#vehicle-<id>) arrives with that vehicle open.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const id = window.location.hash.replace("#vehicle-", "");
    if (!id || !payload.cycles.some((cycle) => cycle.vehicleId === id)) return;
    const frame = window.requestAnimationFrame(() => setOpenIds((current) => new Set(current).add(id)));
    return () => window.cancelAnimationFrame(frame);
  }, [payload.cycles]);

  const paymentCycle = payload.cycles.find((cycle) => cycle.vehicleId === paymentVehicleId);

  if (payload.reconciliationProducts.length === 0) {
    return (
      <EmptyState message="No products are marked for reconciliation. Go to Products & Rates and mark the milk products (e.g. Buffalo Milk, Cow Milk, Lassi) as included in reconciliation." />
    );
  }
  if (payload.vehicles.length === 0) {
    return <EmptyState message="No active vehicles. Add a vehicle in Routes to start reconciliation." />;
  }

  const summary = daySummary(payload.cycles);
  const headline =
    summary.toCollect >= 0.5
      ? `${formatMoney(Math.round(summary.toCollect * 100) / 100)} to collect`
      : summary.ready === 0
        ? "Nothing to collect yet"
        : summary.open === 0
          ? "All collected"
          : "Nothing to collect so far";
  const evening = payload.cycles[0]?.eveningDate ?? payload.cycleDate;

  const toggle = (id: string) =>
    setOpenIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className={cn("flex flex-col gap-4 transition-opacity", isLoading && "opacity-60")}>
      <header className="flex flex-col gap-1">
        <p className="text-xs text-text-secondary">Cycle of {shortDate(evening)} evening and {shortDate(payload.cycleDate)} morning</p>
        <h2 className="text-3xl font-semibold tabular-nums text-text-primary">{headline}</h2>
        <p className="text-sm tabular-nums text-text-secondary">
          Cash sale {formatMoney(Math.round(summary.cashSale * 100) / 100)} from {summary.ready} {summary.ready === 1 ? "vehicle" : "vehicles"} · {formatMoney(summary.handedIn)} handed in
          {summary.open ? ` · ${summary.open} not closed` : ""}
        </p>
      </header>

      <ul className="overflow-hidden rounded-lg border border-surface-border bg-surface">
        {payload.cycles.map((cycle) => (
          <VehicleRow
            key={`${cycle.vehicleId}-${cycle.cycleDate}`}
            cycle={cycle}
            shareTemplate={shareTemplate}
            open={openIds.has(cycle.vehicleId)}
            onToggle={() => toggle(cycle.vehicleId)}
            onRecordCash={() => setPaymentVehicleId(cycle.vehicleId)}
          />
        ))}
      </ul>

      {paymentCycle ? (
        <CashSalePaymentDialog open dbConnected={payload.dbConnected} cycle={paymentCycle} onClose={() => setPaymentVehicleId(null)} />
      ) : null}
    </div>
  );
}
