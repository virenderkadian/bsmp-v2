import { getCurrentCityId } from "@/lib/current-city";
import { resolveDashboardDate } from "@/lib/dashboard-date";
import { getOutstandingCustomers, type OutstandingCustomer } from "@/lib/dashboard-outstanding";
import { getReconciliationPayload } from "@/lib/reconciliation";
import { withDbTimeout } from "@/lib/db-timeout";
import { isCycleReconciled } from "@/lib/stock-entry-math";
import { prisma } from "@/lib/prisma";

function getMonthBounds(date: Date) {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return { start, end };
}

export type RouteReadinessRow = {
  routeId: string;
  routeCode: string;
  routeName: string;
  shift: "MORNING" | "EVENING";
  vehicleId: string | null;
  vehicleCode: string | null;
  vehicleName: string | null;
  hasEntryToday: boolean;
};

export type DashboardProduct = { id: string; name: string; shortName: string | null; unit: string };

export type RouteSummaryRow = {
  routeId: string;
  routeCode: string;
  routeName: string;
  shift: "MORNING" | "EVENING";
  quantityByProduct: Record<string, string>;
  amount: string;
};

export type VehicleCashSaleRow = {
  vehicleId: string;
  vehicleCode: string;
  vehicleName: string;
  quantityByProduct: Record<string, string>;
  amount: string;
};

// One product's line in a card's detail: what was delivered or sold, and its worth.
export type ProductBreakdownRow = { productId: string; name: string; unit: string; quantity: string; amount: string };

// One vehicle's cash position for the selected day: balance = cash sale - payments received,
// so a positive balance is cash the vehicle has not yet handed in.
export type VehicleBalanceRow = {
  vehicleId: string;
  vehicleCode: string;
  vehicleName: string;
  cashSale: string;
  received: string;
  balance: string;
  // Stock and every route of the cycle are in. Until then the cash sale is not a real figure:
  // deliveries without stock read as a shortage, stock without deliveries as a huge sale.
  reconciled: boolean;
  hasStock: boolean;
};

// One route on one day, summed in the database: what the 14-day trend and the comparison with
// the previous week are worked out from.
export type RouteDayTotal = { routeId: string; date: string; quantity: number; value: number };

export type DashboardPayload = {
  dbConnected: boolean;
  today: string;

  // Today's operations
  routesEnteredToday: number;
  totalActiveRoutes: number;
  // Customers on at least one route's sequence in the month being viewed.
  customersOnRoutes: number;
  deliveredQuantityToday: string;
  deliveredValueToday: string;
  vehiclesReconciledToday: number;
  totalReconciliationVehicles: number;
  // Across reconciled vehicles only.
  cashSaleTotalToday: string;

  // Collections & receivables
  paymentsCollectedToday: string;
  paymentCountToday: number;
  // Verified payments from the 1st of the month up to the chosen date.
  collectedThisMonth: string;
  customerOutstandingTotal: string;

  // Last month's bills by status, so a month that was never finished stands out.
  // "Generated" means issued (generated or locked); cancelled bills are not counted.
  previousMonthBills: {
    month: string;
    label: string;
    issued: number;
    locked: number;
    awaitingLock: number;
    draft: number;
    // What was still owed on the issued bills when that month closed.
    dueAtClose: string;
  };

  routeDayTotals: RouteDayTotal[];

  // Setup counts
  activeRoutes: number;
  activeCustomers: number;
  activeVehicles: number;
  activeProducts: number;

  routeReadiness: RouteReadinessRow[];

  dailyEntryProducts: DashboardProduct[];
  routeSummary: RouteSummaryRow[];
  reconciliationProducts: DashboardProduct[];
  vehicleCashSaleSummary: VehicleCashSaleRow[];
  deliveredByProduct: ProductBreakdownRow[];
  cashSaleByProduct: ProductBreakdownRow[];
  outstandingCustomers: OutstandingCustomer[];
  vehicleBalances: VehicleBalanceRow[];
  error?: string;
};

function fallbackPayload(today: string, error?: string): DashboardPayload {
  return {
    dbConnected: false,
    today,
    routesEnteredToday: 0,
    totalActiveRoutes: 0,
    customersOnRoutes: 0,
    deliveredQuantityToday: "0.000",
    deliveredValueToday: "0.00",
    vehiclesReconciledToday: 0,
    totalReconciliationVehicles: 0,
    cashSaleTotalToday: "0.00",
    paymentsCollectedToday: "0.00",
    paymentCountToday: 0,
    collectedThisMonth: "0.00",
    customerOutstandingTotal: "0.00",
    previousMonthBills: { month: "", label: "", issued: 0, locked: 0, awaitingLock: 0, draft: 0, dueAtClose: "0.00" },
    routeDayTotals: [],
    activeRoutes: 0,
    activeCustomers: 0,
    activeVehicles: 0,
    activeProducts: 0,
    routeReadiness: [],
    dailyEntryProducts: [],
    routeSummary: [],
    reconciliationProducts: [],
    vehicleCashSaleSummary: [],
    deliveredByProduct: [],
    cashSaleByProduct: [],
    outstandingCustomers: [],
    vehicleBalances: [],
    error,
  };
}

// `date` is the day the "Today" figures describe (default: today in India). The billing-cycle
// figures use that date's month. Customer outstanding is always as of now.
export async function getDashboardPayload(input?: { date?: string }): Promise<DashboardPayload> {
  const today = resolveDashboardDate(input?.date);

  try {
    const cityId = await getCurrentCityId();
    const { start: monthStart } = getMonthBounds(new Date(`${today}T00:00:00.000Z`));
    const previousMonthStart = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - 1, 1));

    const [
      routes,
      vehicleCount,
      customerCount,
      allProducts,
      dailyEntryProducts,
      todaysEntries,
      verifiedPaymentsToday,
      outstanding,
      monthPayments,
      previousMonthStatusCounts,
      previousMonthDue,
      routeDayRows,
      reconciliationToday,
    ] = await withDbTimeout(
      Promise.all([
        prisma.route.findMany({
          where: { cityId, isActive: true },
          orderBy: [{ shift: "asc" }, { code: "asc" }],
          select: {
            id: true,
            code: true,
            name: true,
            shift: true,
            vehicle: { select: { id: true, code: true, name: true } },
          },
        }),
        prisma.vehicle.count({ where: { cityId, isActive: true } }),
        prisma.customer.count({ where: { cityId, isActive: true } }),
        prisma.product.findMany({ where: { cityId }, select: { id: true, name: true, unit: true, isActive: true } }),
        prisma.product.findMany({
          where: { cityId, isActive: true, showInDailyEntry: true },
          orderBy: { displayOrder: "asc" },
          select: { id: true, name: true, shortName: true, unit: true },
        }),
        prisma.dailyRouteEntry.findMany({
          where: { route: { cityId }, entryDate: new Date(today) },
          select: {
            routeId: true,
            lines: {
              select: {
                productEntries: {
                  select: { productId: true, quantity: true, rateSnapshot: true },
                },
              },
            },
          },
        }),
        prisma.payment.aggregate({
          where: { status: "VERIFIED", paymentDate: new Date(today), customer: { cityId } },
          _sum: { amount: true },
          _count: { _all: true },
        }),
        getOutstandingCustomers(cityId),
        prisma.payment.aggregate({
          where: { status: "VERIFIED", paymentDate: { gte: monthStart, lte: new Date(today) }, customer: { cityId } },
          _sum: { amount: true },
        }),
        // A count per status in SQL, not the bills themselves.
        prisma.monthlyBill.groupBy({
          by: ["status"],
          where: { route: { cityId }, billingMonth: previousMonthStart },
          _count: { _all: true },
        }),
        prisma.monthlyBill.aggregate({
          where: { route: { cityId }, billingMonth: previousMonthStart, status: { in: ["GENERATED", "LOCKED"] }, closingBalance: { gt: 0 } },
          _sum: { closingBalance: true },
        }),
        // One row per route per day for the last fortnight, never the delivery lines themselves.
        prisma.$queryRaw<Array<{ routeId: string; entryDate: Date; quantity: unknown; value: unknown }>>`
          SELECT e."routeId" AS "routeId", e."entryDate" AS "entryDate",
            SUM(dp.quantity)::numeric AS "quantity", SUM(dp.quantity * dp."rateSnapshot")::numeric AS "value"
          FROM "DailyRouteEntryLineProduct" dp
          JOIN "DailyRouteEntryLine" dl ON dl.id = dp."lineId"
          JOIN "DailyRouteEntry" e ON e.id = dl."entryId"
          JOIN "Route" r ON r.id = e."routeId"
          WHERE r."cityId" = ${cityId}::uuid
            AND e."entryDate" > ${new Date(today)}::date - 14 AND e."entryDate" <= ${new Date(today)}::date
          GROUP BY e."routeId", e."entryDate"
        `,
        getReconciliationPayload({ cycleDate: today }),
      ]),
      "Dashboard request",
    );

    // Counted in SQL: a customer on both a morning and an evening route is one customer.
    const [{ count: customersOnRoutes }] = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(DISTINCT s."customerId")::int AS count
      FROM "MonthlyRouteCustomerSequence" s
      JOIN "Route" r ON r.id = s."routeId"
      WHERE r."cityId" = ${cityId}::uuid AND s."sequenceMonth" = ${monthStart}::date AND s."status" = 'ACTIVE'
    `;

    const routesEnteredToday = new Set(todaysEntries.map((entry) => entry.routeId)).size;

    let deliveredQuantityToday = 0;
    let deliveredValueToday = 0;
    for (const entry of todaysEntries) {
      for (const line of entry.lines) {
        for (const productEntry of line.productEntries) {
          const qty = Number(productEntry.quantity);
          deliveredQuantityToday += qty;
          deliveredValueToday += qty * Number(productEntry.rateSnapshot);
        }
      }
    }

    const routeSummary: RouteSummaryRow[] = todaysEntries
      .map((entry) => {
        const route = routes.find((r) => r.id === entry.routeId);
        if (!route) {
          return null;
        }

        const quantityByProduct: Record<string, number> = {};
        let amount = 0;
        for (const line of entry.lines) {
          for (const productEntry of line.productEntries) {
            const qty = Number(productEntry.quantity);
            quantityByProduct[productEntry.productId] = (quantityByProduct[productEntry.productId] ?? 0) + qty;
            amount += qty * Number(productEntry.rateSnapshot);
          }
        }

        return {
          routeId: route.id,
          routeCode: route.code,
          routeName: route.name,
          shift: route.shift,
          quantityByProduct: Object.fromEntries(
            Object.entries(quantityByProduct).map(([productId, qty]) => [productId, qty.toFixed(3)]),
          ),
          amount: amount.toFixed(2),
        };
      })
      .filter((row): row is RouteSummaryRow => row !== null);

    // Vehicles with nothing assigned and nothing recorded are not part of the day.
    const cycles = reconciliationToday.cycles.filter(
      (cycle) => cycle.eveningRoutes.length + cycle.morningRoutes.length > 0 || cycle.hasStockEntry,
    );
    const reconciledCycles = cycles.filter(isCycleReconciled);

    const vehicleCashSaleSummary: VehicleCashSaleRow[] = reconciledCycles
      .filter((cycle) => cycle.products.some((product) => Number(product.leftover) !== 0))
      .map((cycle) => ({
        vehicleId: cycle.vehicleId,
        vehicleCode: cycle.vehicleCode,
        vehicleName: cycle.vehicleName,
        quantityByProduct: Object.fromEntries(
          cycle.products.map((product) => [product.productId, product.leftover]),
        ),
        amount: cycle.cashSaleAmount,
      }));

    const customerOutstandingTotal = outstanding.total;

    const productInfo = new Map(allProducts.map((product) => [product.id, product]));
    const deliveredTotals = new Map<string, { quantity: number; amount: number }>();
    for (const entry of todaysEntries) {
      for (const line of entry.lines) {
        for (const productEntry of line.productEntries) {
          const qty = Number(productEntry.quantity);
          const current = deliveredTotals.get(productEntry.productId) ?? { quantity: 0, amount: 0 };
          current.quantity += qty;
          current.amount += qty * Number(productEntry.rateSnapshot);
          deliveredTotals.set(productEntry.productId, current);
        }
      }
    }
    const deliveredByProduct: ProductBreakdownRow[] = [...deliveredTotals.entries()]
      .filter(([, total]) => total.quantity !== 0)
      .map(([productId, total]) => ({
        productId,
        name: productInfo.get(productId)?.name ?? "Unknown product",
        unit: productInfo.get(productId)?.unit ?? "",
        quantity: total.quantity.toFixed(3),
        amount: total.amount.toFixed(2),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Cash sale = the leftover milk of every vehicle, valued at the product's rate.
    const cashTotals = new Map<string, { name: string; unit: string; quantity: number; amount: number }>();
    for (const cycle of reconciledCycles) {
      for (const product of cycle.products) {
        const quantity = Number(product.leftover);
        if (quantity === 0) continue;
        const current = cashTotals.get(product.productId) ?? { name: product.productName, unit: product.unit, quantity: 0, amount: 0 };
        current.quantity += quantity;
        current.amount += Number(product.leftoverValue);
        cashTotals.set(product.productId, current);
      }
    }
    const cashSaleByProduct: ProductBreakdownRow[] = [...cashTotals.entries()]
      .map(([productId, total]) => ({ productId, name: total.name, unit: total.unit, quantity: total.quantity.toFixed(3), amount: total.amount.toFixed(2) }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const cashSaleTotalToday = reconciledCycles.reduce((sum, cycle) => sum + Number(cycle.cashSaleAmount), 0);

    const routeReadiness: RouteReadinessRow[] = routes.map((route) => ({
      routeId: route.id,
      routeCode: route.code,
      routeName: route.name,
      shift: route.shift,
      vehicleId: route.vehicle?.id ?? null,
      vehicleCode: route.vehicle?.code ?? null,
      vehicleName: route.vehicle?.name ?? null,
      hasEntryToday: todaysEntries.some((entry) => entry.routeId === route.id),
    }));

    return {
      dbConnected: true,
      today,
      routesEnteredToday,
      totalActiveRoutes: routes.length,
      customersOnRoutes,
      deliveredQuantityToday: deliveredQuantityToday.toFixed(3),
      deliveredValueToday: deliveredValueToday.toFixed(2),
      vehiclesReconciledToday: reconciledCycles.length,
      totalReconciliationVehicles: cycles.length,
      cashSaleTotalToday: cashSaleTotalToday.toFixed(2),
      paymentsCollectedToday: Number(verifiedPaymentsToday._sum.amount ?? 0).toFixed(2),
      paymentCountToday: verifiedPaymentsToday._count._all,
      collectedThisMonth: Number(monthPayments._sum.amount ?? 0).toFixed(2),
      customerOutstandingTotal: customerOutstandingTotal.toFixed(2),
      previousMonthBills: (() => {
        const countOf = (status: string) =>
          previousMonthStatusCounts.find((row) => row.status === status)?._count._all ?? 0;
        const locked = countOf("LOCKED");
        const awaitingLock = countOf("GENERATED");

        return {
          month: previousMonthStart.toISOString().slice(0, 7),
          label: previousMonthStart.toLocaleString("en-IN", { month: "long", timeZone: "UTC" }),
          issued: locked + awaitingLock,
          locked,
          awaitingLock,
          draft: countOf("DRAFT"),
          dueAtClose: Number(previousMonthDue._sum.closingBalance ?? 0).toFixed(2),
        };
      })(),
      routeDayTotals: routeDayRows.map((row) => ({
        routeId: row.routeId,
        date: row.entryDate.toISOString().slice(0, 10),
        quantity: Number(row.quantity),
        value: Number(row.value),
      })),
      activeRoutes: routes.length,
      activeCustomers: customerCount,
      activeVehicles: vehicleCount,
      activeProducts: allProducts.filter((product) => product.isActive).length,
      routeReadiness,
      dailyEntryProducts,
      routeSummary,
      reconciliationProducts: reconciliationToday.reconciliationProducts.map((product) => ({
        id: product.id,
        name: product.name,
        shortName: null,
        unit: product.unit,
      })),
      vehicleCashSaleSummary,
      deliveredByProduct,
      cashSaleByProduct,
      outstandingCustomers: outstanding.rows,
      vehicleBalances: cycles.map((cycle) => ({
        vehicleId: cycle.vehicleId,
        vehicleCode: cycle.vehicleCode,
        vehicleName: cycle.vehicleName,
        cashSale: cycle.cashSaleAmount,
        received: cycle.paymentsReceived,
        balance: cycle.balance,
        reconciled: isCycleReconciled(cycle),
        hasStock: cycle.hasStockEntry,
      })),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load dashboard data.";

    return fallbackPayload(today, message);
  }
}
