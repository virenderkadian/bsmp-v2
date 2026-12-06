"use client";

import Link from "next/link";
import { CashReportScreen } from "@/app/reconciliation/cash-report-screen";
import { MissedDays } from "@/app/reconciliation/missed-days";
import { ReconciliationScreen } from "@/app/reconciliation/reconciliation-screen";
import { addDays, dateInputClass, formatDate } from "@/app/reconciliation/shared";
import { StockSheet, type EntryMode } from "@/app/reconciliation/stock-sheet";
import type { StockField } from "@/app/reconciliation/use-stock-drafts";
import { useLoadingBar } from "@/components/admin/loading-bar";
import { MasterTabs } from "@/components/admin/master-tabs";
import type { CashReportPayload, ReconciliationPayload, StockRangePayload } from "@/lib/reconciliation";
import { buildWhatsAppShareUrl, buildWholeDayShareMessage } from "@/lib/reconciliation-share";

export type ReconciliationTab = "cycle" | "cash-report";

const button =
  "inline-flex h-10 items-center justify-center rounded-lg border border-surface-border-strong bg-surface px-4 text-sm font-medium text-text-primary transition-colors hover:border-accent hover:bg-surface-muted";

// The day is where vehicles are checked and cash is taken; entering stock and catching up are
// forms opened from it. The cash report is the read-out over a range.
//
// Each view is a URL, because each needs a different query.
export function ReconciliationTabs({
  tab,
  reconciliation,
  cashReport,
  stockRange,
  entry,
  shareTemplate,
  wholeDayShareTemplate,
  payVehicleId,
}: {
  tab: ReconciliationTab;
  reconciliation: ReconciliationPayload | null;
  cashReport: CashReportPayload | null;
  stockRange: StockRangePayload | null;
  entry: { step: StockField; mode: EntryMode; vehicleId?: string } | null;
  shareTemplate: string;
  wholeDayShareTemplate: string;
  payVehicleId?: string;
}) {
  const { navigate } = useLoadingBar();

  if (stockRange) {
    return <MissedDays key={`${stockRange.vehicleId}-${stockRange.from}-${stockRange.to}`} payload={stockRange} />;
  }
  if (entry && reconciliation) {
    return (
      <StockSheet key={reconciliation.cycleDate} payload={reconciliation} initialStep={entry.step} initialMode={entry.mode} focusVehicleId={entry.vehicleId} />
    );
  }

  const goToCycleDate = (cycleDate: string) => navigate(`/reconciliation?cycleDate=${cycleDate}`);
  const step: StockField = reconciliation?.cycles.some((cycle) => cycle.hasStockEntry) ? "returned" : "given";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MasterTabs
          tabs={[{ value: "cycle", label: "Day" }, { value: "cash-report", label: "Cash report" }]}
          activeValue={tab}
          onChange={(value) => navigate(value === "cycle" ? "/reconciliation" : "/reconciliation?tab=cash-report")}
          className="w-fit shrink-0"
        />
        {tab === "cycle" && reconciliation ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="Previous day" title="Previous day" onClick={() => goToCycleDate(addDays(reconciliation.cycleDate, -1))} className={button}>‹</button>
              <input
                type="date"
                aria-label="Cycle date"
                title={formatDate(reconciliation.cycleDate, { weekday: "long", day: "numeric", month: "long" })}
                value={reconciliation.cycleDate}
                onChange={(event) => event.target.value && goToCycleDate(event.target.value)}
                className={dateInputClass}
              />
              <button type="button" aria-label="Next day" title="Next day" onClick={() => goToCycleDate(addDays(reconciliation.cycleDate, 1))} className={button}>›</button>
            </div>
            {reconciliation.cycles.length > 0 ? (
              <a href={buildWhatsAppShareUrl(buildWholeDayShareMessage(reconciliation.cycles, wholeDayShareTemplate))} target="_blank" rel="noopener noreferrer" className={button}>
                Share day
              </a>
            ) : null}
            <Link href={`/reconciliation?view=missed&to=${reconciliation.cycleDate}`} prefetch={false} className={button}>Missed days</Link>
            <Link
              href={`/reconciliation?cycleDate=${reconciliation.cycleDate}&view=entry&step=${step}`}
              prefetch={false}
              className="inline-flex h-10 items-center justify-center rounded-lg border border-accent bg-accent px-4 text-sm font-medium text-accent-contrast transition-colors hover:bg-accent-hover"
            >
              Enter stock
            </Link>
          </div>
        ) : null}
      </div>

      {tab === "cycle" && reconciliation ? (
        <>
          {reconciliation.error ? <div className="text-sm text-status-danger-text">{reconciliation.error}</div> : null}
          <ReconciliationScreen key={reconciliation.cycleDate} payVehicleId={payVehicleId} payload={reconciliation} shareTemplate={shareTemplate} />
        </>
      ) : null}

      {tab === "cash-report" && cashReport ? <CashReportScreen payload={cashReport} /> : null}
    </div>
  );
}
