"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { setOffRouteBillStatus } from "@/app/monthly-bills/off-route/actions";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  countDeskBills,
  matchesDeskFilters,
  needsPrintedBill,
  NO_DESK_FILTERS,
  sumDeskBills,
  summariseRoutes,
  type DeskBill,
  type DeskBillStatus,
  type DeskFilters,
} from "@/lib/billing-desk";
import type { BillingDesk } from "@/lib/billing-desk-data";
import type { OffRouteDueRow } from "@/lib/off-route-dues";
import { cn } from "@/lib/utils";
import { setBillsStatus } from "./actions";
import { BillDrawer } from "./bill-drawer";
import { BillFilters, SelectionBar } from "./bill-filters";
import { BillList } from "./bill-list";
import { DeskToolbar, Notice, TotalsStrip } from "./desk-header";
import { OffRouteList } from "./off-route-list";
import { RouteRail, sameView, type DeskView } from "./route-rail";
import { RouteSummaryView } from "./route-summary";
import { billsPrintUrl, buttonClass, deskUrl, monthLabel, openPrint, routeLabel, routeMeta, STATUS_EFFECT, STATUS_LABEL, summaryPrintUrl } from "./ui";

type StatusChange = { billIds: string[]; status: DeskBillStatus; title: string };
type OffRouteChange = { row: OffRouteDueRow; status: "GENERATED" | "LOCKED" };
type NoticeState = { ok: boolean; text: string } | null;

export function BillingDeskScreen({
  desk,
  offRoute,
  isAdmin,
}: {
  desk: BillingDesk;
  offRoute: { rows: OffRouteDueRow[]; total: number };
  isAdmin: boolean;
}) {
  const router = useRouter();
  const { month, routes, bills } = desk;

  const [view, setView] = useState<DeskView>({ kind: "all" });
  const [allRoutesMode, setAllRoutesMode] = useState<"summary" | "customers">("summary");
  const [filters, setFilters] = useState<DeskFilters>(NO_DESK_FILTERS);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openBillId, setOpenBillId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [statusChange, setStatusChange] = useState<StatusChange | null>(null);
  const [offRouteChange, setOffRouteChange] = useState<OffRouteChange | null>(null);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [saving, startSaving] = useTransition();

  // ----- derived data -----
  const routeById = useMemo(() => new Map(routes.map((route) => [route.id, route])), [routes]);
  const summaries = useMemo(() => summariseRoutes(routes.map((route) => route.id), bills), [routes, bills]);
  const inScope = useMemo(() => (view.kind === "route" ? bills.filter((bill) => bill.routeId === view.routeId) : bills), [bills, view]);
  const shown = useMemo(() => inScope.filter((bill) => matchesDeskFilters(bill, filters)), [inScope, filters]);
  const allTotals = useMemo(() => sumDeskBills(bills), [bills]);
  const scopeTotals = useMemo(() => sumDeskBills(inScope), [inScope]);
  const scopeCounts = useMemo(() => countDeskBills(inScope), [inScope]);
  const shownTotals = useMemo(() => sumDeskBills(shown), [shown]);
  const selectedBills = bills.filter((bill) => selected.has(bill.id));
  const selectedRouteIds = [...new Set(selectedBills.map((bill) => bill.routeId))];
  const openBill = bills.find((bill) => bill.id === openBillId) ?? null;
  const currentRoute = view.kind === "route" ? routeById.get(view.routeId) : undefined;
  const showBillList = view.kind === "route" || (view.kind === "all" && allRoutesMode === "customers");

  // ----- navigation -----
  const pickView = (next: DeskView) => {
    if (sameView(view, next)) return;
    setView(next);
    setSelected(new Set());
    setMenuFor(null);
  };
  const goToMonth = (next: string) => {
    setSelected(new Set());
    setOpenBillId(null);
    router.push(deskUrl(next));
  };

  // ----- selection -----
  const toggleBill = (billId: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(billId)) next.delete(billId);
      else next.add(billId);
      return next;
    });
  const toggleAllShown = () => {
    const allShownSelected = shown.length > 0 && shown.every((bill) => selected.has(bill.id));
    setSelected(allShownSelected ? new Set() : new Set(shown.map((bill) => bill.id)));
  };

  // ----- printing -----
  const printBills = (routeId: string, billIds?: string[]) => openPrint(billsPrintUrl(month, routeId, billIds));
  const printSummary = (routeId?: string) => openPrint(summaryPrintUrl(month, routeId));

  // ----- status changes (always confirmed first) -----
  const askStatusChange = (targets: DeskBill[], status: DeskBillStatus) => {
    setMenuFor(null);
    const toChange = targets.filter((bill) => bill.status !== status);
    if (toChange.length === 0) return;
    const title =
      targets.length === 1
        ? `Change ${targets[0].customerName}'s ${monthLabel(month)} bill from ${STATUS_LABEL[targets[0].status]} to ${STATUS_LABEL[status]}?`
        : `Change ${toChange.length} bills to ${STATUS_LABEL[status]}?`;
    setStatusChange({ billIds: targets.map((bill) => bill.id), status, title });
  };
  const applyStatusChange = () => {
    if (!statusChange) return;
    const change = statusChange;
    startSaving(async () => {
      const result = await setBillsStatus({ billIds: change.billIds, status: change.status });
      setNotice({ ok: result.ok, text: result.message });
      setStatusChange(null);
      if (result.ok) setSelected(new Set());
      router.refresh();
    });
  };
  const applyOffRouteChange = () => {
    if (!offRouteChange) return;
    const { row, status } = offRouteChange;
    startSaving(async () => {
      const result = await setOffRouteBillStatus({ billId: row.billId, status });
      setNotice({ ok: result.ok, text: result.ok ? `${row.customerName}: ${result.message}` : result.message });
      setOffRouteChange(null);
      router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      <DeskToolbar month={month} search={filters.search} onMonth={goToMonth} onSearch={(search) => setFilters({ ...filters, search })} />
      <TotalsStrip totals={scopeTotals} counts={scopeCounts} />
      <Notice notice={notice} />

      <div className="flex flex-col gap-3 2xl:flex-row 2xl:items-start">
        <RouteRail
          view={view}
          routes={routeById}
          summaries={summaries}
          allCount={bills.length}
          allClosing={allTotals.closingBalance}
          offRouteCount={offRoute.rows.length}
          offRouteTotal={offRoute.total}
          onPick={pickView}
        />

        <section className="min-w-0 flex-1 overflow-hidden rounded-xl border border-surface-border bg-surface">
          {view.kind === "all" ? (
            <PanelHeader>
              <div role="group" aria-label="All routes view" className="flex overflow-hidden rounded-md border border-surface-border-strong">
                {(["summary", "customers"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={allRoutesMode === mode}
                    onClick={() => setAllRoutesMode(mode)}
                    className={cn("h-8 px-3 text-xs font-medium transition-colors", allRoutesMode === mode ? "bg-accent text-accent-contrast" : "bg-surface text-text-primary hover:bg-surface-muted")}
                  >
                    {mode === "summary" ? "Route summary" : "All customers"}
                  </button>
                ))}
              </div>
              <button type="button" className={cn(buttonClass, "ml-auto")} onClick={() => printSummary()}>
                Print summary · all routes
              </button>
            </PanelHeader>
          ) : null}

          {currentRoute ? (
            <PanelHeader>
              <div className="mr-2 min-w-0">
                <h3 className="text-sm font-semibold text-text-primary">{routeLabel(currentRoute)}</h3>
                <p className="text-xs text-text-secondary">
                  {routeMeta(currentRoute)} · {inScope.length} bills
                </p>
              </div>
              <div className="ml-auto flex flex-wrap gap-2">
                <button type="button" className={buttonClass} onClick={() => printSummary(currentRoute.id)}>
                  Route summary
                </button>
                <button type="button" className={buttonClass} disabled={inScope.length === 0} onClick={() => printBills(currentRoute.id)}>
                  Print all bills · {inScope.length}
                </button>
                <PrintNotOnWhatsApp bills={inScope} onPrint={(billIds) => printBills(currentRoute.id, billIds)} />
              </div>
            </PanelHeader>
          ) : null}

          {view.kind === "all" && allRoutesMode === "summary" ? (
            <RouteSummaryView
              summaries={summaries}
              routes={routeById}
              totals={allTotals}
              onOpen={(routeId) => pickView({ kind: "route", routeId })}
              onPrintSummary={printSummary}
              onPrintBills={(routeId) => printBills(routeId)}
            />
          ) : null}

          {showBillList ? (
            <>
              <BillFilters bills={inScope} filters={filters} onChange={setFilters} />
              <SelectionBar
                count={selected.size}
                canPrint={selectedRouteIds.length === 1}
                canChangeStatus={isAdmin}
                onPrint={() => printBills(selectedRouteIds[0], selectedBills.map((bill) => bill.id))}
                onStatus={(status) => askStatusChange(selectedBills, status)}
                onClear={() => setSelected(new Set())}
              />
              {shown.length === 0 ? (
                <p className="py-16 text-center text-sm text-text-secondary">
                  {inScope.length === 0 ? "No bills for this month yet. Generate them on Monthly Bills." : "No bills match these filters."}
                </p>
              ) : (
                <BillList
                  bills={shown}
                  totals={shownTotals}
                  routeCodeOf={view.kind === "all" ? (routeId) => routeById.get(routeId)?.code ?? "" : undefined}
                  selected={selected}
                  openBillId={openBillId}
                  canChangeStatus={isAdmin}
                  menuFor={menuFor}
                  onToggle={toggleBill}
                  onToggleAll={toggleAllShown}
                  onOpen={setOpenBillId}
                  onPrint={(bill) => printBills(bill.routeId, [bill.id])}
                  onMenu={setMenuFor}
                  onStatus={(bill, status) => askStatusChange([bill], status)}
                />
              )}
            </>
          ) : null}

          {view.kind === "off-route" ? (
            <OffRouteList
              rows={offRoute.rows}
              total={offRoute.total}
              canChangeStatus={isAdmin}
              onChangeStatus={(row) => setOffRouteChange({ row, status: row.billStatus === "LOCKED" ? "GENERATED" : "LOCKED" })}
            />
          ) : null}
        </section>
      </div>

      {/* Clicking anywhere else closes an open status menu. */}
      {menuFor ? <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuFor(null)} /> : null}

      {openBill ? (
        <BillDrawer
          key={openBill.id}
          bill={openBill}
          route={routeById.get(openBill.routeId)}
          month={month}
          canChangeStatus={isAdmin}
          onClose={() => setOpenBillId(null)}
          onStatus={(status) => askStatusChange([openBill], status)}
          onPrint={() => printBills(openBill.routeId, [openBill.id])}
          onPaymentSaved={() => router.refresh()}
        />
      ) : null}

      <ConfirmDialog
        open={statusChange !== null}
        title={statusChange?.title ?? ""}
        description={statusChange ? STATUS_EFFECT[statusChange.status] : undefined}
        confirmLabel={statusChange ? `Change to ${STATUS_LABEL[statusChange.status]}` : "Confirm"}
        pending={saving}
        onClose={() => setStatusChange(null)}
        onSubmit={(event) => {
          event.preventDefault();
          applyStatusChange();
        }}
      />
      <ConfirmDialog
        open={offRouteChange !== null}
        title={offRouteChange ? `${offRouteChange.status === "LOCKED" ? "Lock" : "Change to Generated"}: ${offRouteChange.row.customerName}?` : ""}
        description={offRouteChange ? STATUS_EFFECT[offRouteChange.status] : undefined}
        confirmLabel={offRouteChange?.status === "LOCKED" ? "Lock bill" : "Change to Generated"}
        pending={saving}
        onClose={() => setOffRouteChange(null)}
        onSubmit={(event) => {
          event.preventDefault();
          applyOffRouteChange();
        }}
      />
    </div>
  );
}

function PanelHeader({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 border-b border-surface-border px-3 py-2.5">{children}</div>;
}

function PrintNotOnWhatsApp({ bills, onPrint }: { bills: DeskBill[]; onPrint: (billIds: string[]) => void }) {
  const paperOnly = bills.filter((bill) => needsPrintedBill(bill.whatsApp.state));
  return (
    <button
      type="button"
      className={cn(buttonClass, "border-status-warning-text/40 bg-status-warning-bg text-status-warning-text")}
      disabled={paperOnly.length === 0}
      onClick={() => onPrint(paperOnly.map((bill) => bill.id))}
    >
      Print not on WhatsApp · {paperOnly.length}
    </button>
  );
}
