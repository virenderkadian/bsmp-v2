"use client";

import { formatMoney } from "@/app/format-money";
import type { RouteSummary } from "@/lib/billing-desk";
import type { DeskRoute } from "@/lib/billing-desk-data";
import { cn } from "@/lib/utils";
import { routeLabel } from "./ui";

// What the desk is looking at: every route, one route, or the customers who
// are on no route any more.
export type DeskView = { kind: "all" } | { kind: "route"; routeId: string } | { kind: "off-route" };

export function sameView(a: DeskView, b: DeskView) {
  return a.kind === b.kind && (a.kind !== "route" || (b.kind === "route" && a.routeId === b.routeId));
}

// A row of tabs that scrolls sideways, and a column beside the bills only on
// very wide screens, so the bills table keeps its full width at office sizes.
export function RouteRail({
  view,
  routes,
  summaries,
  allCount,
  allClosing,
  offRouteCount,
  offRouteTotal,
  onPick,
}: {
  view: DeskView;
  routes: Map<string, DeskRoute>;
  summaries: RouteSummary[];
  allCount: number;
  allClosing: number;
  offRouteCount: number;
  offRouteTotal: number;
  onPick: (view: DeskView) => void;
}) {
  return (
    <nav
      aria-label="Routes"
      className="flex gap-2 overflow-x-auto pb-1 2xl:w-64 2xl:shrink-0 2xl:flex-col 2xl:gap-0.5 2xl:overflow-visible 2xl:rounded-xl 2xl:border 2xl:border-surface-border 2xl:bg-surface 2xl:p-1.5"
    >
      <RailItem
        active={view.kind === "all"}
        onClick={() => onPick({ kind: "all" })}
        title="All routes"
        count={allCount}
        meta={`Route summary · ${formatMoney(allClosing)}`}
      />
      {summaries.map((summary) => {
        const route = routes.get(summary.routeId);
        return (
          <RailItem
            key={summary.routeId}
            active={view.kind === "route" && view.routeId === summary.routeId}
            onClick={() => onPick({ kind: "route", routeId: summary.routeId })}
            title={routeLabel(route)}
            count={summary.bills.length}
            meta={route ? `${route.shift.toLowerCase()} · ${route.vehicleLabel || "no vehicle"}` : ""}
            note={summary.counts.toPrint > 0 ? `${summary.counts.toPrint} to print` : undefined}
          />
        );
      })}
      <RailItem
        active={view.kind === "off-route"}
        onClick={() => onPick({ kind: "off-route" })}
        title="Not on any route"
        count={offRouteCount}
        meta={`still owe ${formatMoney(offRouteTotal)}`}
        warn
      />
    </nav>
  );
}

function RailItem({
  active,
  onClick,
  title,
  count,
  meta,
  note,
  warn,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  count: number;
  meta: string;
  note?: string;
  warn?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "shrink-0 rounded-lg border px-3 py-2 text-left transition-colors 2xl:w-full 2xl:border-transparent",
        active ? (warn ? "border-status-warning-text/40 bg-status-warning-bg" : "border-accent/40 bg-accent-soft") : "border-surface-border bg-surface hover:bg-surface-muted",
      )}
    >
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className={cn("whitespace-nowrap text-text-primary", active ? "font-semibold" : "font-medium")}>{title}</span>
        <span className={cn("tabular-nums", warn ? "text-status-warning-text" : "text-text-secondary")}>{count}</span>
      </div>
      <div className="whitespace-nowrap text-xs text-text-secondary">{meta}</div>
      {note ? <div className="text-xs text-status-warning-text">{note}</div> : null}
    </button>
  );
}
