import type { DashboardPayload, RouteDayTotal, VehicleBalanceRow } from "@/lib/dashboard";
import type { OutstandingCustomer } from "@/lib/dashboard-outstanding";
import { groupRoutesByVehicle, type VehicleRouteGroup } from "@/lib/dashboard-routes";
import { isUnsettled } from "@/lib/vehicle-balance";

// What the dashboard works out from its figures: what needs doing, where each vehicle stands,
// how the day compares and where the money is owed. No database access, so it can be tested.

export type VehicleStatus = { label: string; tone: "success" | "warning" | "danger" };

export type VehicleRow = {
  key: string;
  vehicleId: string | null;
  name: string;
  routes: VehicleRouteGroup["routes"];
  savedCount: number;
  delivered: number;
  // Null until the vehicle's cycle is reconciled.
  cashSale: number | null;
  received: number;
  toHandIn: number | null;
  status: VehicleStatus;
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

// Money in hand matters most, then what has not been typed in yet.
export function vehicleStatus(group: { routes: unknown[]; savedCount: number }, cash: VehicleBalanceRow | undefined): VehicleStatus {
  const missing = group.routes.length - group.savedCount;
  if (cash?.reconciled) {
    if (Number(cash.cashSale) < 0) return { label: "Shortage", tone: "danger" };
    if (isUnsettled(cash) && Number(cash.balance) > 0) return { label: "Cash pending", tone: "warning" };
  }
  if (missing > 0) {
    return group.savedCount === 0
      ? { label: "Not started", tone: "danger" }
      : { label: `${plural(missing, "route")} missing`, tone: "warning" };
  }
  if (cash && !cash.reconciled) {
    return { label: cash.hasStock ? "Not reconciled" : "Stock not entered", tone: "warning" };
  }
  if (cash && isUnsettled(cash)) return { label: "Extra received", tone: "warning" };
  return { label: cash ? "Settled" : "Entered", tone: "success" };
}

export function buildVehicleRows(payload: Pick<DashboardPayload, "routeReadiness" | "routeSummary" | "vehicleBalances">): VehicleRow[] {
  const cashByVehicle = new Map(payload.vehicleBalances.map((row) => [row.vehicleId, row]));
  const groups = groupRoutesByVehicle(payload.routeReadiness, payload.routeSummary);
  // A vehicle with stock recorded but no route of its own still has cash to account for.
  const listed = new Set(groups.map((group) => group.vehicleId));
  for (const cash of payload.vehicleBalances) {
    if (!listed.has(cash.vehicleId)) {
      groups.push({ vehicleId: cash.vehicleId, vehicleCode: cash.vehicleCode, vehicleName: cash.vehicleName, routes: [], savedCount: 0, quantityByProduct: {}, amount: 0 });
    }
  }

  return groups.map((group) => {
    const cash = group.vehicleId ? cashByVehicle.get(group.vehicleId) : undefined;
    return {
      key: group.vehicleId ?? "none",
      vehicleId: group.vehicleId,
      name: group.vehicleName,
      routes: group.routes,
      savedCount: group.savedCount,
      delivered: group.amount,
      cashSale: cash?.reconciled ? Number(cash.cashSale) : null,
      received: Number(cash?.received ?? 0),
      toHandIn: cash?.reconciled ? Number(cash.balance) : null,
      status: vehicleStatus(group, cash),
    };
  });
}

// Cash across the reconciled vehicles.
export function cashPosition(rows: VehicleRow[]) {
  const reconciled = rows.filter((row) => row.cashSale !== null);
  const sum = (pick: (row: VehicleRow) => number) => reconciled.reduce((total, row) => total + pick(row), 0);
  return {
    vehicles: reconciled.length,
    sale: sum((row) => row.cashSale ?? 0),
    received: sum((row) => row.received),
    toGo: sum((row) => row.toHandIn ?? 0),
    shortage: sum((row) => Math.max(0, -(row.cashSale ?? 0))),
  };
}

export type AttentionItem = {
  key: string;
  tone: "danger" | "warning";
  figure: string;
  title: string;
  detail: string;
  action: string;
  href: string;
};

export function attentionItems(
  payload: Pick<DashboardPayload, "today" | "previousMonthBills">,
  rows: VehicleRow[],
  money: (value: number) => string,
): AttentionItem[] {
  const date = payload.today;
  const reconciliation = (vehicleId: string, pay = false) =>
    `/reconciliation?cycleDate=${date}${pay ? `&pay=${vehicleId}` : ""}#vehicle-${vehicleId}`;
  const items: AttentionItem[] = [];

  const behind = rows.filter((row) => row.savedCount < row.routes.length);
  const missing = behind.reduce((sum, row) => sum + row.routes.length - row.savedCount, 0);
  if (missing > 0) {
    const first = behind[0].routes.find((route) => !route.saved)!;
    items.push({
      key: "routes",
      tone: "danger",
      figure: String(missing),
      title: missing === 1 ? "route has no daily entry" : "routes have no daily entry",
      detail: behind
        .map((row) =>
          row.savedCount === 0
            ? `${row.name} has not started (${plural(row.routes.length, "route")})`
            : `${row.name} is missing ${row.routes.length - row.savedCount}`,
        )
        .join(" · "),
      action: "Open Daily Entry",
      href: `/daily-entry?routeId=${first.routeId}&entryDate=${date}`,
    });
  }

  for (const row of rows) {
    if (row.vehicleId && row.cashSale !== null && row.cashSale <= -0.005) {
      items.push({
        key: `shortage-${row.vehicleId}`,
        tone: "danger",
        figure: money(-row.cashSale),
        title: `shortage on ${row.name}`,
        detail: "More was delivered and returned than was given",
        action: "Check stock",
        href: reconciliation(row.vehicleId),
      });
    }
  }

  for (const row of rows) {
    if (row.vehicleId && row.cashSale !== null && row.cashSale >= 0 && (row.toHandIn ?? 0) >= 0.005) {
      items.push({
        key: `cash-${row.vehicleId}`,
        tone: "warning",
        figure: money(row.toHandIn!),
        title: "cash not handed in",
        detail: `${row.name} · cash sale ${money(row.cashSale)}, received ${money(row.received)}`,
        action: "Record payment",
        href: reconciliation(row.vehicleId, true),
      });
    }
  }

  const unreconciled = rows.filter((row) => row.vehicleId && row.cashSale === null);
  if (unreconciled.length > 0) {
    items.push({
      key: "reconciliation",
      tone: "warning",
      figure: String(unreconciled.length),
      title: unreconciled.length === 1 ? "vehicle is not reconciled" : "vehicles are not reconciled",
      detail: unreconciled.map((row) => row.name).join(" · "),
      action: "Open reconciliation",
      href: `/reconciliation?cycleDate=${date}`,
    });
  }

  const bills = payload.previousMonthBills;
  const open = bills.awaitingLock + bills.draft;
  if (open > 0) {
    items.push({
      key: "bills",
      tone: "warning",
      figure: String(open),
      title: `of ${bills.label}’s bills ${open === 1 ? "is" : "are"} not locked`,
      detail: `${bills.awaitingLock} generated, ${bills.draft} still in draft`,
      action: "Open bills",
      href: `/monthly-bills?month=${bills.month}`,
    });
  }

  return items;
}

const addDays = (date: string, days: number) => {
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
};

// The fortnight ending on the chosen date, a day with no entry counting as nothing.
export function trendDays(totals: RouteDayTotal[], date: string) {
  const days = Array.from({ length: 14 }, (_, index) => ({ date: addDays(date, index - 13), quantity: 0 }));
  const byDate = new Map(days.map((day) => [day.date, day]));
  for (const row of totals) {
    const day = byDate.get(row.date);
    if (day) day.quantity += row.quantity;
  }
  const earlier = days.slice(0, 13).filter((day) => day.quantity > 0);
  const average = earlier.length ? earlier.reduce((sum, day) => sum + day.quantity, 0) / earlier.length : null;
  return { days, average };
}

// What the routes entered on the chosen date usually deliver: each one's average over the days it
// ran in the week before. Comparing a half-entered day with a whole one would always look bad.
export function sameRoutesAverage(totals: RouteDayTotal[], date: string): number | null {
  const entered = new Set(totals.filter((row) => row.date === date).map((row) => row.routeId));
  const from = addDays(date, -7);
  let sum = 0;
  let found = false;
  for (const routeId of entered) {
    const week = totals.filter((row) => row.routeId === routeId && row.date >= from && row.date < date);
    if (week.length === 0) continue;
    found = true;
    sum += week.reduce((total, row) => total + row.value, 0) / week.length;
  }
  return found ? sum : null;
}

export function owedByRoute(customers: OutstandingCustomer[]) {
  const routes = new Map<string, { routeId: string; label: string; total: number; count: number }>();
  for (const customer of customers) {
    const route = routes.get(customer.routeId) ?? { routeId: customer.routeId, label: customer.routeLabel, total: 0, count: 0 };
    route.total += customer.outstanding;
    route.count += 1;
    routes.set(customer.routeId, route);
  }
  const biggest = customers.map((customer) => customer.outstanding).sort((a, b) => b - a);
  return {
    routes: [...routes.values()].sort((a, b) => b.total - a.total),
    biggest: biggest[0] ?? 0,
    topTen: biggest.slice(0, 10).reduce((sum, value) => sum + value, 0),
  };
}
