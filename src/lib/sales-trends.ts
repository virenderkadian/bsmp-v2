import "server-only";
import { getCurrentCityId } from "@/lib/current-city";
import { todayInIndia } from "@/lib/dashboard-date";
import { withDbTimeout } from "@/lib/db-timeout";
import { prisma } from "@/lib/prisma";
import {
  addDays,
  buildTrendData,
  periodWindow,
  resolvePeriodEnd,
  type TrendData,
  type TrendInput,
  type TrendPeriod,
  type TrendShift,
} from "@/lib/sales-trends-math";

export type TrendPayload = { data: TrendData; error?: string };

const day = (value: Date) => value.toISOString().slice(0, 10);
const asDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

// `date` is the day picked on the dashboard: the period ends there, or at the latest complete day.
export async function getSalesTrends(input: { period: TrendPeriod; date?: string }): Promise<TrendPayload> {
  const today = todayInIndia();
  const candidate = input.date && input.date < today ? input.date : today;
  const empty: TrendInput = { vehicles: [], routes: [], products: [], deliveries: [], stock: [], deposits: [] };

  try {
    const cityId = await getCurrentCityId();
    // Far enough back for the period and the one before it, even if the period ends a day earlier,
    // plus the evening round that belongs to the first cycle.
    const length = periodWindow(input.period, candidate).length;
    const span = input.period === "month" ? 31 : length;
    const since = asDate(addDays(candidate, -(2 * span + 3)));
    const until = asDate(candidate);

    const [vehicles, routes, firstEntries, products, deliveries, stock, deposits] = await withDbTimeout(
      Promise.all([
        prisma.vehicle.findMany({ where: { cityId }, orderBy: { code: "asc" }, select: { id: true, name: true, isActive: true } }),
        prisma.route.findMany({
          where: { cityId, isActive: true },
          orderBy: { code: "asc" },
          select: { id: true, code: true, name: true, shift: true, vehicleId: true },
        }),
        prisma.dailyRouteEntry.groupBy({ by: ["routeId"], where: { route: { cityId } }, _min: { entryDate: true } }),
        prisma.product.findMany({
          where: { cityId },
          orderBy: [{ displayOrder: "asc" }, { code: "asc" }],
          select: { id: true, name: true, unit: true, isActive: true, defaultRate: true, includeInReconciliation: true },
        }),
        // Summed in the database: one row per day, route and product, never the delivery lines.
        prisma.$queryRaw<
          Array<{ entryDate: Date; routeId: string; vehicleId: string; shift: TrendShift; productId: string | null; quantity: unknown; value: unknown; loaded: unknown }>
        >`
          SELECT e."entryDate" AS "entryDate", e."routeId" AS "routeId", COALESCE(e."vehicleId", r."vehicleId") AS "vehicleId",
            r."shift" AS "shift", dp."productId" AS "productId",
            COALESCE(SUM(dp.quantity), 0)::numeric AS "quantity",
            COALESCE(SUM(dp.quantity * dp."rateSnapshot"), 0)::numeric AS "value",
            COALESCE(SUM(dp.quantity) FILTER (WHERE dl.skipped = false), 0)::numeric AS "loaded"
          FROM "DailyRouteEntry" e
          JOIN "Route" r ON r.id = e."routeId"
          LEFT JOIN "DailyRouteEntryLine" dl ON dl."entryId" = e.id
          LEFT JOIN "DailyRouteEntryLineProduct" dp ON dp."lineId" = dl.id
          WHERE r."cityId" = ${cityId}::uuid AND e."entryDate" >= ${since} AND e."entryDate" <= ${until}
          GROUP BY e."entryDate", e."routeId", COALESCE(e."vehicleId", r."vehicleId"), r."shift", dp."productId"
        `,
        prisma.vehicleCycleStock.findMany({
          where: { vehicle: { cityId }, cycleDate: { gte: since, lte: until } },
          select: { vehicleId: true, productId: true, cycleDate: true, givenQty: true, returnedQty: true, rateSnapshot: true },
        }),
        prisma.vehicleCashSalePayment.groupBy({
          by: ["vehicleId", "cycleDate"],
          where: { vehicle: { cityId }, status: "VERIFIED", cycleDate: { gte: since, lte: until } },
          _sum: { amount: true },
        }),
      ]),
      "Trends request",
      20_000,
    );

    const firstByRoute = new Map(firstEntries.map((row) => [row.routeId, row._min.entryDate]));
    const trendInput: TrendInput = {
      vehicles,
      routes: routes.map((route) => {
        const first = firstByRoute.get(route.id);
        return { id: route.id, label: `${route.code} - ${route.name}`, shift: route.shift, vehicleId: route.vehicleId, firstEntry: first ? day(first) : null };
      }),
      products: products.map((product) => ({
        id: product.id,
        name: product.name,
        unit: product.unit,
        defaultRate: Number(product.defaultRate),
        reconciles: product.isActive && product.includeInReconciliation,
      })),
      deliveries: deliveries.map((row) => ({
        date: day(row.entryDate),
        routeId: row.routeId,
        vehicleId: row.vehicleId,
        shift: row.shift,
        productId: row.productId,
        quantity: Number(row.quantity),
        value: Number(row.value),
        loadedQuantity: Number(row.loaded),
      })),
      stock: stock.map((row) => ({
        date: day(row.cycleDate),
        vehicleId: row.vehicleId,
        productId: row.productId,
        given: Number(row.givenQty),
        returned: Number(row.returnedQty),
        rate: row.rateSnapshot === null ? null : Number(row.rateSnapshot),
      })),
      deposits: deposits.map((row) => ({ date: day(row.cycleDate), vehicleId: row.vehicleId, amount: Number(row._sum.amount ?? 0) })),
    };

    let end = resolvePeriodEnd(trendInput, candidate, today);
    // On the 1st there is no earlier day in the month yet, so show the day as it stands.
    if (input.period === "month" && end.slice(0, 7) !== candidate.slice(0, 7)) end = candidate;

    return { data: buildTrendData(trendInput, input.period, end) };
  } catch (error) {
    return {
      data: buildTrendData(empty, input.period, candidate),
      error: error instanceof Error ? error.message : "Unable to load trends.",
    };
  }
}
