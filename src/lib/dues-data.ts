import "server-only";
import { getLedgerForCustomers } from "@/lib/bill-ledger";
import type { CustomerPayments, IssuedBill } from "@/lib/customer-dues";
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
export async function loadDues(
  cityId: string,
  customerIds: string[],
): Promise<{ issued: IssuedBill[]; payments: Map<string, CustomerPayments> }> {
  if (customerIds.length === 0) {
    return { issued: [], payments: new Map() };
  }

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
      }>
    >`
      SELECT DISTINCT ON (b."customerId")
        b.id, b."customerId", b."routeId", b."billingMonth", b.status::text AS status,
        b."paymentAmount", b."closingBalance"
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
  }));

  return { issued, payments };
}
