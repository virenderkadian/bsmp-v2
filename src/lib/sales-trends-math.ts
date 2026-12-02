// Pure core of the dashboard's Trends view: which days the periods cover, which vehicle-days
// are complete enough to count cash, and the totals the screen shows. No database here, so it
// can be unit tested and also run in the browser when the product filter changes.

import { computeLeftover, computeLeftoverValue } from "@/lib/reconciliation-math";

export type TrendPeriod = "7" | "30" | "month";
export type TrendShift = "MORNING" | "EVENING";

export function parsePeriod(input: string | undefined): TrendPeriod {
  return input === "7" || input === "month" ? input : "30";
}

export function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function listDays(from: string, to: string) {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

// The days shown and the same number of days just before them.
export function periodWindow(period: TrendPeriod, end: string) {
  const from = period === "month" ? `${end.slice(0, 7)}-01` : addDays(end, 1 - Number(period));
  const length = listDays(from, end).length;
  return { from, to: end, previousFrom: addDays(from, -length), previousTo: addDays(from, -1), length };
}

export type TrendInput = {
  vehicles: Array<{ id: string; name: string; isActive: boolean }>;
  // Active routes with the first day each was ever entered: a route is not "missing" before that.
  routes: Array<{ id: string; label: string; shift: TrendShift; vehicleId: string; firstEntry: string | null }>;
  products: Array<{ id: string; name: string; unit: string; defaultRate: number; reconciles: boolean }>;
  // One row per entry date, route, vehicle and product. productId is null for an entry with no
  // products, which still counts as the route having been entered.
  deliveries: Array<{
    date: string;
    routeId: string;
    vehicleId: string;
    shift: TrendShift;
    productId: string | null;
    quantity: number;
    value: number;
    // Without skipped lines, which is what reconciliation subtracts from the stock.
    loadedQuantity: number;
  }>;
  stock: Array<{ date: string; vehicleId: string; productId: string; given: number; returned: number; rate: number | null }>;
  deposits: Array<{ date: string; vehicleId: string; amount: number }>;
};

export type MissingRoute = { routeId: string; label: string; entryDate: string };
export type VehicleDay = { date: string; vehicleId: string; hasStock: boolean; missing: MissingRoute[]; complete: boolean };

const key = (...parts: string[]) => parts.join("|");

function indexInput(input: TrendInput) {
  const entered = new Set<string>();
  const ran = new Set<string>();
  const loaded = new Map<string, number>();
  for (const row of input.deliveries) {
    entered.add(key(row.routeId, row.date));
    ran.add(key(row.vehicleId, row.shift, row.date));
    if (row.productId) {
      const id = key(row.vehicleId, row.shift, row.date, row.productId);
      loaded.set(id, (loaded.get(id) ?? 0) + row.loadedQuantity);
    }
  }
  const stock = new Map<string, TrendInput["stock"][number]>();
  const stocked = new Set<string>();
  for (const row of input.stock) {
    stock.set(key(row.vehicleId, row.date, row.productId), row);
    if (input.products.some((product) => product.id === row.productId && product.reconciles)) {
      stocked.add(key(row.vehicleId, row.date));
    }
  }
  return { entered, ran, loaded, stock, stocked };
}

// One entry per vehicle and cycle date that had anything to account for. A cycle is the previous
// evening's rounds and this morning's. A route that ran on another vehicle that day is not missing.
export function buildVehicleDays(input: TrendInput, days: string[]): VehicleDay[] {
  const index = indexInput(input);
  const result: VehicleDay[] = [];
  for (const date of days) {
    for (const vehicle of input.vehicles) {
      if (!vehicle.isActive) continue;
      const shifts: Array<[TrendShift, string]> = [["EVENING", addDays(date, -1)], ["MORNING", date]];
      const missing: MissingRoute[] = [];
      let expected = 0;
      let ran = false;
      for (const [shift, entryDate] of shifts) {
        if (index.ran.has(key(vehicle.id, shift, entryDate))) ran = true;
        for (const route of input.routes) {
          if (route.vehicleId !== vehicle.id || route.shift !== shift) continue;
          if (!route.firstEntry || route.firstEntry > entryDate) continue;
          expected += 1;
          if (!index.entered.has(key(route.id, entryDate))) missing.push({ routeId: route.id, label: route.label, entryDate });
        }
      }
      const hasStock = index.stocked.has(key(vehicle.id, date));
      if (!hasStock && !ran && expected === 0) continue;
      result.push({ date, vehicleId: vehicle.id, hasStock, missing, complete: hasStock && missing.length === 0 && (ran || expected > 0) });
    }
  }
  return result;
}

// The period ends today only once every vehicle's cycle for today is in; a half-entered day
// would read as a collapse in sales.
export function resolvePeriodEnd(input: TrendInput, candidate: string, today: string) {
  if (candidate < today) return candidate;
  const todays = buildVehicleDays(input, [today]);
  return todays.length > 0 && todays.every((day) => day.complete) ? today : addDays(today, -1);
}

// What one vehicle sold of one product on one day. Cash is zero unless the vehicle-day is complete.
export type TrendCell = {
  date: string;
  vehicleId: string;
  productId: string;
  quantity: number;
  value: number;
  cashQuantity: number;
  cashValue: number;
};

export function buildCells(input: TrendInput, days: string[], vehicleDays: VehicleDay[]): TrendCell[] {
  const index = indexInput(input);
  const wanted = new Set(days);
  const cells = new Map<string, TrendCell>();
  const cell = (date: string, vehicleId: string, productId: string) => {
    const id = key(date, vehicleId, productId);
    let found = cells.get(id);
    if (!found) {
      found = { date, vehicleId, productId, quantity: 0, value: 0, cashQuantity: 0, cashValue: 0 };
      cells.set(id, found);
    }
    return found;
  };

  for (const row of input.deliveries) {
    if (!row.productId || !wanted.has(row.date)) continue;
    const target = cell(row.date, row.vehicleId, row.productId);
    target.quantity += row.quantity;
    target.value += row.value;
  }

  for (const day of vehicleDays) {
    if (!day.complete || !wanted.has(day.date)) continue;
    for (const product of input.products) {
      if (!product.reconciles) continue;
      const stock = index.stock.get(key(day.vehicleId, day.date, product.id));
      const leftover = computeLeftover({
        given: stock?.given ?? 0,
        eveningDelivered: index.loaded.get(key(day.vehicleId, "EVENING", addDays(day.date, -1), product.id)) ?? 0,
        morningDelivered: index.loaded.get(key(day.vehicleId, "MORNING", day.date, product.id)) ?? 0,
        returned: stock?.returned ?? 0,
      });
      // Quantities carry three decimals; anything smaller is floating point noise.
      const quantity = Math.round(leftover * 1000) / 1000;
      if (quantity === 0) continue;
      const target = cell(day.date, day.vehicleId, product.id);
      target.cashQuantity += quantity;
      target.cashValue += computeLeftoverValue(quantity, stock?.rate ?? product.defaultRate);
    }
  }

  return [...cells.values()].filter((entry) => entry.quantity !== 0 || entry.value !== 0 || entry.cashQuantity !== 0);
}

export type TrendTotals = { quantity: number; value: number; cashQuantity: number; cashValue: number };
export type PreviousTotal = TrendTotals & { vehicleId: string; productId: string };
export type RouteSale = { routeId: string; vehicleId: string; label: string; shift: TrendShift; productId: string; value: number };

export type TrendData = {
  period: TrendPeriod;
  from: string;
  to: string;
  days: string[];
  // dayCount: the vehicle-days of the period that had anything to account for.
  vehicles: Array<{ id: string; name: string; dayCount: number }>;
  products: Array<{ id: string; name: string; unit: string }>;
  cells: TrendCell[];
  previous: PreviousTotal[];
  routeSales: RouteSale[];
  received: Array<{ vehicleId: string; amount: number }>;
  vehicleDayCount: number;
  incomplete: Array<{ date: string; vehicleId: string; hasStock: boolean; missing: MissingRoute[] }>;
};

function emptyTotals(): TrendTotals {
  return { quantity: 0, value: 0, cashQuantity: 0, cashValue: 0 };
}

function addTotals(target: TrendTotals, row: TrendTotals) {
  target.quantity += row.quantity;
  target.value += row.value;
  target.cashQuantity += row.cashQuantity;
  target.cashValue += row.cashValue;
}

export function buildTrendData(input: TrendInput, period: TrendPeriod, end: string): TrendData {
  const window = periodWindow(period, end);
  const days = listDays(window.from, window.to);
  const previousDays = listDays(window.previousFrom, window.previousTo);
  const vehicleDays = buildVehicleDays(input, days);
  const cells = buildCells(input, days, vehicleDays);

  const previous = new Map<string, PreviousTotal>();
  for (const entry of buildCells(input, previousDays, buildVehicleDays(input, previousDays))) {
    const id = key(entry.vehicleId, entry.productId);
    const total = previous.get(id) ?? { vehicleId: entry.vehicleId, productId: entry.productId, ...emptyTotals() };
    addTotals(total, entry);
    previous.set(id, total);
  }

  const inWindow = (date: string) => date >= window.from && date <= window.to;
  const routeSales = new Map<string, RouteSale>();
  const routeLabels = new Map(input.routes.map((route) => [route.id, route.label]));
  for (const row of input.deliveries) {
    if (!row.productId || !inWindow(row.date)) continue;
    const id = key(row.vehicleId, row.routeId, row.productId);
    const sale =
      routeSales.get(id) ??
      { routeId: row.routeId, vehicleId: row.vehicleId, label: routeLabels.get(row.routeId) ?? "Closed route", shift: row.shift, productId: row.productId, value: 0 };
    sale.value += row.value;
    routeSales.set(id, sale);
  }

  const received = new Map<string, number>();
  for (const deposit of input.deposits) {
    if (inWindow(deposit.date)) received.set(deposit.vehicleId, (received.get(deposit.vehicleId) ?? 0) + deposit.amount);
  }

  const seen = new Set([...cells.map((entry) => entry.vehicleId), ...vehicleDays.map((day) => day.vehicleId)]);
  const sold = new Set([...cells.map((entry) => entry.productId), ...[...previous.values()].map((entry) => entry.productId)]);

  return {
    period,
    from: window.from,
    to: window.to,
    days,
    vehicles: input.vehicles
      .filter((vehicle) => seen.has(vehicle.id))
      .map(({ id, name }) => ({ id, name, dayCount: vehicleDays.filter((day) => day.vehicleId === id).length })),
    products: input.products.filter((product) => sold.has(product.id)).map(({ id, name, unit }) => ({ id, name, unit })),
    cells,
    previous: [...previous.values()],
    routeSales: [...routeSales.values()],
    received: [...received].map(([vehicleId, amount]) => ({ vehicleId, amount })),
    vehicleDayCount: vehicleDays.length,
    incomplete: vehicleDays.filter((day) => !day.complete).map(({ date, vehicleId, hasStock, missing }) => ({ date, vehicleId, hasStock, missing })),
  };
}

export type TrendSeries = { delivered: number[]; cash: number[] };

export type VehicleTrend = {
  id: string;
  name: string;
  totals: TrendTotals;
  sale: number;
  previousSale: number;
  share: number;
  series: TrendSeries;
  // Over every product, whatever the filter: money is handed in per vehicle, not per product.
  notHandedIn: number;
  shortage: number;
  incompleteDays: number;
  completeDays: number;
  routes: Array<{ routeId: string; label: string; shift: TrendShift; value: number }>;
};

export type ProductTrend = {
  id: string;
  name: string;
  unit: string;
  totals: TrendTotals;
  sale: number;
  quantity: number;
  previousQuantity: number;
  // Delivered and cash quantity per day, in the product's own unit.
  series: TrendSeries;
  byVehicle: Array<{ id: string; name: string; quantity: number; cashQuantity: number }>;
};

// Everything on screen for "all products" (productId "") or for one product.
export function summariseTrends(data: TrendData, productId: string) {
  const matches = (row: { productId: string }) => !productId || row.productId === productId;
  const dayIndex = new Map(data.days.map((day, index) => [day, index]));
  const emptySeries = (): TrendSeries => ({ delivered: data.days.map(() => 0), cash: data.days.map(() => 0) });

  const totals = emptyTotals();
  const series = emptySeries();
  for (const entry of data.cells.filter(matches)) {
    addTotals(totals, entry);
    const index = dayIndex.get(entry.date)!;
    series.delivered[index] += entry.value;
    series.cash[index] += entry.cashValue;
  }
  const sale = totals.value + totals.cashValue;
  const previousSale = data.previous.filter(matches).reduce((sum, row) => sum + row.value + row.cashValue, 0);

  const vehicles: VehicleTrend[] = data.vehicles.map((vehicle) => {
    const own = data.cells.filter((entry) => entry.vehicleId === vehicle.id);
    const vehicleTotals = emptyTotals();
    const vehicleSeries = emptySeries();
    let shortage = 0;
    for (const entry of own.filter(matches)) {
      addTotals(vehicleTotals, entry);
      const index = dayIndex.get(entry.date)!;
      vehicleSeries.delivered[index] += entry.value;
      vehicleSeries.cash[index] += entry.cashValue;
      if (entry.cashValue < 0) shortage -= entry.cashValue;
    }
    const vehicleSale = vehicleTotals.value + vehicleTotals.cashValue;
    const routes = new Map<string, VehicleTrend["routes"][number]>();
    for (const row of data.routeSales.filter((row) => row.vehicleId === vehicle.id && matches(row))) {
      const route = routes.get(row.routeId) ?? { routeId: row.routeId, label: row.label, shift: row.shift, value: 0 };
      route.value += row.value;
      routes.set(row.routeId, route);
    }
    return {
      id: vehicle.id,
      name: vehicle.name,
      totals: vehicleTotals,
      sale: vehicleSale,
      previousSale: data.previous.filter((row) => row.vehicleId === vehicle.id && matches(row)).reduce((sum, row) => sum + row.value + row.cashValue, 0),
      share: sale > 0 ? (vehicleSale / sale) * 100 : 0,
      series: vehicleSeries,
      notHandedIn:
        own.reduce((sum, entry) => sum + entry.cashValue, 0) -
        (data.received.find((row) => row.vehicleId === vehicle.id)?.amount ?? 0),
      shortage,
      incompleteDays: data.incomplete.filter((day) => day.vehicleId === vehicle.id).length,
      completeDays: vehicle.dayCount - data.incomplete.filter((day) => day.vehicleId === vehicle.id).length,
      routes: [...routes.values()].sort((a, b) => b.value - a.value),
    };
  });

  const products: ProductTrend[] = data.products
    .filter((product) => !productId || product.id === productId)
    .map((product) => {
      const own = data.cells.filter((entry) => entry.productId === product.id);
      const productTotals = emptyTotals();
      const productSeries = emptySeries();
      for (const entry of own) {
        addTotals(productTotals, entry);
        const index = dayIndex.get(entry.date)!;
        productSeries.delivered[index] += entry.quantity;
        productSeries.cash[index] += entry.cashQuantity;
      }
      return {
        ...product,
        totals: productTotals,
        sale: productTotals.value + productTotals.cashValue,
        quantity: productTotals.quantity + productTotals.cashQuantity,
        previousQuantity: data.previous.filter((row) => row.productId === product.id).reduce((sum, row) => sum + row.quantity + row.cashQuantity, 0),
        series: productSeries,
        byVehicle: data.vehicles
          .map((vehicle) => {
            const rows = own.filter((entry) => entry.vehicleId === vehicle.id);
            return {
              id: vehicle.id,
              name: vehicle.name,
              quantity: rows.reduce((sum, entry) => sum + entry.quantity + entry.cashQuantity, 0),
              cashQuantity: rows.reduce((sum, entry) => sum + entry.cashQuantity, 0),
            };
          })
          .filter((row) => row.quantity !== 0 || row.cashQuantity !== 0),
      };
    })
    .sort((a, b) => b.sale - a.sale);

  return { totals, sale, previousSale, series, vehicles, products };
}

// Percentage change against the period before; null when there is nothing to compare with.
export function changePercent(current: number, previous: number) {
  return previous > 0 ? ((current - previous) / previous) * 100 : null;
}
