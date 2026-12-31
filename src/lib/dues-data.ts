import "server-only";
import { getLedgerForCustomers } from "@/lib/bill-ledger";
import { todayInIndia } from "@/lib/dashboard-date";
import type { CustomerPayments, IssuedBill } from "@/lib/customer-dues";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// Everything customer-dues.ts needs to decide who owes what, for a set of
// customers, read cheaply:
//
//   - each customer's LATEST issued (GENERATED or LOCKED) bill — one row per
//     customer, picked in Postgres with DISTINCT ON. Older bills are not needed:
//     a bill's closing balance already carries every earlier month.
//   - their ledger totals (verified payments, LOCKED bills' frozen payments),
//     summed in Postgres.
//
// The dashboard's "who owes", the driver app's dues screen and WhatsApp
// payment reminders all read this, so they cannot disagree. Each used to load
// every issued bill, for every month, for every owing customer — a list that
// grew every month.
// The first day of the current month in India, as a Date at UTC midnight
// (how sequenceMonth and billingMonth are stored).
function currentMonthStart(now = new Date()): Date {
  return new Date(`${todayInIndia(now).slice(0, 7)}-01T00:00:00.000Z`);
}

// "Still on a route" for a customer's latest bill: an ACTIVE sequence row in a
// month after that bill, or in the current month. The current month matters
// for this month's own bill, whose customer is on this month's route even
// though next month's sequence doesn't exist yet.
const ON_LATER_ROUTE_SQL = (currentMonth: Date) => Prisma.sql`
  EXISTS (
    SELECT 1 FROM "MonthlyRouteCustomerSequence" s
    WHERE s."customerId" = b."customerId"
      AND s.status = 'ACTIVE'
      AND (s."sequenceMonth" > b."billingMonth" OR s."sequenceMonth" >= ${currentMonth})
  )`;

export async function loadDues(
  cityId: string,
  customerIds: string[],
  now = new Date(),
): Promise<{ issued: IssuedBill[]; payments: Map<string, CustomerPayments> }> {
  if (customerIds.length === 0) {
    return { issued: [], payments: new Map() };
  }
  const currentMonth = currentMonthStart(now);

  const [latestBills, payments] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        id: string;
        customerId: string;
        routeId: string;
        billingMonth: Date;
        status: "GENERATED" | "LOCKED";
        paymentAmount: unknown;
        closingBalance: unknown;
        onLaterRoute: boolean;
      }>
    >`
      SELECT DISTINCT ON (b."customerId")
        b.id, b."customerId", b."routeId", b."billingMonth", b.status::text AS status,
        b."paymentAmount", b."closingBalance", ${ON_LATER_ROUTE_SQL(currentMonth)} AS "onLaterRoute"
      FROM "MonthlyBill" b
      JOIN "Route" r ON r.id = b."routeId"
      WHERE r."cityId" = ${cityId}::uuid
        AND b."customerId" = ANY(${customerIds}::uuid[])
        AND b.status IN ('GENERATED', 'LOCKED')
      ORDER BY b."customerId", b."billingMonth" DESC, b."updatedAt" DESC
    `,
    getLedgerForCustomers(prisma, cityId, customerIds),
  ]);

  const issued: IssuedBill[] = latestBills.map((bill) => ({
    billId: bill.id,
    customerId: bill.customerId,
    routeId: bill.routeId,
    month: bill.billingMonth.toISOString().slice(0, 7),
    status: bill.status,
    paymentAmount: Number(bill.paymentAmount),
    closingBalance: Number(bill.closingBalance),
    onLaterRoute: bill.onLaterRoute,
  }));

  return { issued, payments };
}

// Customers on NO route now whose latest issued bill still shows money owed,
// optionally only bills on one vehicle's routes. Just ids: loadDues and
// customer-dues.ts decide the real amount (payments after the lock count).
// statuses: ["LOCKED"] for the screens that already list GENERATED bills,
// both for the office "Not on any route" list.
export async function findOffRouteCandidates(
  cityId: string,
  options: { vehicleId?: string; statuses: Array<"GENERATED" | "LOCKED">; now?: Date },
): Promise<string[]> {
  const currentMonth = currentMonthStart(options.now);
  const rows = await prisma.$queryRaw<Array<{ customerId: string }>>`
    SELECT l."customerId" FROM (
      SELECT DISTINCT ON (b."customerId")
        b."customerId", b."routeId", b."billingMonth", b.status::text AS status, b."closingBalance",
        ${ON_LATER_ROUTE_SQL(currentMonth)} AS "onLaterRoute"
      FROM "MonthlyBill" b
      JOIN "Route" r ON r.id = b."routeId"
      WHERE r."cityId" = ${cityId}::uuid
        AND b.status IN ('GENERATED', 'LOCKED')
      ORDER BY b."customerId", b."billingMonth" DESC, b."updatedAt" DESC
    ) l
    JOIN "Route" r ON r.id = l."routeId"
    WHERE l."onLaterRoute" = false
      AND l."closingBalance" > 0
      AND l.status = ANY(${options.statuses}::text[])
      ${options.vehicleId ? Prisma.sql`AND r."vehicleId" = ${options.vehicleId}::uuid` : Prisma.empty}
  `;
  return rows.map((row) => row.customerId);
}
