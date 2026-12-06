// Pure rules behind the reconciliation day view and the stock entry forms. No database and no
// React, so they can be unit tested and shared by the server and the screens.

import type { ReconciliationCycle } from "@/lib/reconciliation";
import { computeLeftover, computeLeftoverValue } from "@/lib/reconciliation-math";

export const MAX_STOCK_QUANTITY = 9_999_999;

// What was typed in a stock box: null when left empty, "invalid" when it is not a quantity.
export function parseStockQty(input: string): number | null | "invalid" {
  const text = input.trim();
  if (text === "") return null;
  if (!/^(\d+(\.\d{0,3})?|\.\d{1,3})$/.test(text)) return "invalid";
  const value = Number(text);
  return value <= MAX_STOCK_QUANTITY ? value : "invalid";
}

type CycleLine = ReconciliationCycle["products"][number];

// A product line with whatever has been typed but not yet saved laid over it.
export function previewLine(line: CycleLine, typed: { given?: number | null; returned?: number | null }) {
  const given = typed.given ?? Number(line.given);
  const returned = typed.returned ?? Number(line.returned);
  const stockSaved = line.stockSaved || (typed.given ?? typed.returned ?? null) !== null;
  const leftover =
    Math.round(
      computeLeftover({ given, returned, eveningDelivered: Number(line.eveningDelivered), morningDelivered: Number(line.morningDelivered) }) * 1000,
    ) / 1000;
  return { given, returned, stockSaved, leftover, value: computeLeftoverValue(leftover, Number(line.rate)) };
}

// The cash sale of one vehicle as it would stand with the typed figures: null when there is no
// stock at all.
export function previewCashSale(cycle: ReconciliationCycle, typed: (productId: string) => { given?: number | null; returned?: number | null }) {
  const lines = cycle.products.map((line) => previewLine(line, typed(line.productId)));
  if (!lines.some((line) => line.stockSaved)) return null;
  return lines.reduce((sum, line) => sum + line.value, 0);
}

function missingRoutes(cycle: ReconciliationCycle) {
  return [
    ...cycle.eveningRoutes.filter((route) => !route.hasEntry).map((route) => ({ ...route, entryDate: cycle.eveningDate })),
    ...cycle.morningRoutes.filter((route) => !route.hasEntry).map((route) => ({ ...route, entryDate: cycle.cycleDate })),
  ];
}

// Stock and every route of the cycle are in, so the cash sale is a real figure.
// A shift with no route behind it has nothing to wait for.
export function isCycleReconciled(cycle: ReconciliationCycle) {
  const routes = cycle.eveningRoutes.length + cycle.morningRoutes.length;
  return cycle.hasStockEntry && routes > 0 && missingRoutes(cycle).length === 0;
}

export type CycleState =
  | { kind: "no-stock" }
  | { kind: "route-missing"; routeId: string; routeName: string; entryDate: string; count: number }
  | { kind: "no-routes" }
  | { kind: "collect"; amount: number }
  | { kind: "shortage" }
  | { kind: "done" };

// Where one vehicle stands, as the single next thing to do. Half a rupee either way is rounding.
export function cycleState(cycle: ReconciliationCycle): CycleState {
  if (!cycle.hasStockEntry) return { kind: "no-stock" };
  const missing = missingRoutes(cycle);
  if (missing.length > 0) {
    return { kind: "route-missing", routeId: missing[0].id, routeName: missing[0].name, entryDate: missing[0].entryDate, count: missing.length };
  }
  if (cycle.eveningRoutes.length + cycle.morningRoutes.length === 0) return { kind: "no-routes" };
  if (Number(cycle.balance) >= 0.5) return { kind: "collect", amount: Number(cycle.balance) };
  if (Number(cycle.cashSaleAmount) <= -0.5) return { kind: "shortage" };
  return { kind: "done" };
}

// The day's headline, over the vehicles whose cash sale can be known.
export function daySummary(cycles: ReconciliationCycle[]) {
  const ready = cycles.filter(isCycleReconciled);
  return {
    toCollect: ready.reduce((sum, cycle) => sum + Math.max(0, Number(cycle.balance)), 0),
    cashSale: ready.reduce((sum, cycle) => sum + Number(cycle.cashSaleAmount), 0),
    handedIn: ready.reduce((sum, cycle) => sum + Number(cycle.paymentsReceived), 0),
    ready: ready.length,
    open: cycles.length - ready.length,
  };
}

// The rate for a stock row being created for a day that has already passed: the one saved on the
// closest earlier stock of the same product, if it is recent, so catching up after a rate change
// does not price old milk at the new rate. Existing rows always keep their own rate.
export function rateForNewStock(input: { cycleDate: string; today: string; currentRate: number; earlier?: { cycleDate: string; rate: number } | null }) {
  if (input.cycleDate >= input.today || !input.earlier) return input.currentRate;
  const gap = (Date.parse(input.cycleDate) - Date.parse(input.earlier.cycleDate)) / 86_400_000;
  return gap <= 7 ? input.earlier.rate : input.currentRate;
}

// Fast entry's vehicle box: an exact code or number wins, otherwise the only partial match.
export function matchVehicle<T extends { code: string; name: string }>(query: string, vehicles: T[]): T | null {
  const text = query.trim().toLowerCase();
  if (!text) return null;
  const exact = vehicles.filter((vehicle) => vehicle.code.toLowerCase() === text || vehicle.name.toLowerCase() === text);
  if (exact.length === 1) return exact[0];
  if (/^\d+$/.test(text)) {
    const numbered = vehicles.filter((vehicle) => Number(vehicle.name.match(/(\d+)\D*$/)?.[1]) === Number(text));
    if (numbered.length === 1) return numbered[0];
  }
  const partial = vehicles.filter((vehicle) => `${vehicle.code} ${vehicle.name}`.toLowerCase().includes(text));
  return partial.length === 1 ? partial[0] : null;
}
