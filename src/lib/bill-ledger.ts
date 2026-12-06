// Collection ledger used by bill generation, locking, and the live summary.
//
// Model: a customer's currently-open (not LOCKED) bill absorbs every verified
// payment that hasn't already been frozen into an earlier LOCKED bill. So:
//
//   received-against-open-bill = (all VERIFIED payments for the customer)
//                              − (Σ paymentAmount of that customer's LOCKED bills)
//
// Locked bills keep their frozen paymentAmount/closing (which is what carries
// forward as the next month's opening). This needs no per-payment tagging and
// no schema change — the lock status is the boundary.

import type { prisma } from "@/lib/prisma";

// Typed off the app's own extended client (type-only import: nothing from
// prisma.ts is loaded at runtime here). Every caller passes `prisma` itself.
type LedgerClient = Pick<typeof prisma, "payment" | "monthlyBill">;

export type CustomerLedger = {
  // Sum of every VERIFIED payment for the customer (all dates, all routes).
  totalVerified: number;
  // Sum of the customer's LOCKED bills' frozen paymentAmount.
  lockedPaid: number;
};

// Per-customer totals for the whole city.
//
// Summed in Postgres (GROUP BY customerId): one row per customer comes back,
// not every payment and locked bill the city has ever had. The old row-by-row
// version grew with all history and was a major source of DB egress.
export async function getCityCustomerLedger(
  client: LedgerClient,
  cityId: string,
): Promise<Map<string, CustomerLedger>> {
  return sumLedger(client, cityId);
}

// The same totals for just these customers — for screens that already know
// who they care about (who owes, reminders, the driver's dues list).
export async function getLedgerForCustomers(
  client: LedgerClient,
  cityId: string,
  customerIds: string[],
): Promise<Map<string, CustomerLedger>> {
  if (customerIds.length === 0) {
    return new Map();
  }
  return sumLedger(client, cityId, customerIds);
}

async function sumLedger(
  client: LedgerClient,
  cityId: string,
  customerIds?: string[],
): Promise<Map<string, CustomerLedger>> {
  const forCustomers = customerIds ? { customerId: { in: customerIds } } : {};
  const [paymentSums, lockedSums] = await Promise.all([
    client.payment.groupBy({
      by: ["customerId"],
      where: { status: "VERIFIED", route: { cityId }, ...forCustomers },
      _sum: { amount: true },
    }),
    client.monthlyBill.groupBy({
      by: ["customerId"],
      where: { status: "LOCKED", route: { cityId }, ...forCustomers },
      _sum: { paymentAmount: true },
    }),
  ]);

  const ledger = new Map<string, CustomerLedger>();
  const ensure = (customerId: string) => {
    const existing = ledger.get(customerId);
    if (existing) {
      return existing;
    }
    const created = { totalVerified: 0, lockedPaid: 0 };
    ledger.set(customerId, created);
    return created;
  };

  for (const row of paymentSums) {
    ensure(row.customerId).totalVerified += Number(row._sum.amount ?? 0);
  }
  for (const row of lockedSums) {
    ensure(row.customerId).lockedPaid += Number(row._sum.paymentAmount ?? 0);
  }

  return ledger;
}

// Amount collected against a customer's current open bill = everything not yet
// frozen into a locked bill. Never negative (a fully-paid customer reads 0 for
// a freshly opened next bill).
export function receivedAgainstOpenBill(ledger: CustomerLedger | undefined): number {
  if (!ledger) {
    return 0;
  }
  return Math.max(0, ledger.totalVerified - ledger.lockedPaid);
}

// The same totals as getCityCustomerLedger's per-customer entry, scoped to one
// customer and summed in Postgres. Use this wherever only one customer's
// figures are needed (single-customer generate, one bill's status change,
// the customer profile).
export async function getSingleCustomerLedger(
  client: LedgerClient,
  cityId: string,
  customerId: string,
): Promise<CustomerLedger> {
  const [payments, lockedBills] = await Promise.all([
    client.payment.aggregate({
      where: { status: "VERIFIED", customerId, route: { cityId } },
      _sum: { amount: true },
    }),
    client.monthlyBill.aggregate({
      where: { status: "LOCKED", customerId, route: { cityId } },
      _sum: { paymentAmount: true },
    }),
  ]);

  return {
    totalVerified: Number(payments._sum.amount ?? 0),
    lockedPaid: Number(lockedBills._sum.paymentAmount ?? 0),
  };
}

type LockGuardClient = {
  monthlyBill: {
    findFirst: (args: {
      where: { customerId: string; status: "LOCKED" };
      orderBy: { updatedAt: "desc" };
      select: { id: true; billingMonth: true; updatedAt: true };
    }) => Promise<{ id: string; billingMonth: Date; updatedAt: Date } | null>;
  };
};

// A payment that's already been folded into a LOCKED bill must not change
// amount or verified-status without unlocking that bill first — the lock
// freezes paymentAmount from the pool at that instant, and nothing re-sums it
// afterward. Edit the payment anyway and the locked bill's frozen figure
// silently drifts from reality, permanently hiding the difference from every
// later bill (a customer's payment edited a day after their bill locked once
// left a ₹185 hole that resurfaced two months later as "missing" money).
// A bill's updatedAt is only touched when its status/amounts are (re)written,
// so for a bill currently LOCKED it doubles as "when this lock was taken."
export async function findLockingBill(
  client: LockGuardClient,
  customerId: string,
  paymentCreatedAt: Date,
): Promise<{ id: string; billingMonth: Date } | null> {
  const latestLock = await client.monthlyBill.findFirst({
    where: { customerId, status: "LOCKED" },
    orderBy: { updatedAt: "desc" },
    select: { id: true, billingMonth: true, updatedAt: true },
  });

  if (!latestLock || paymentCreatedAt > latestLock.updatedAt) {
    return null;
  }

  return { id: latestLock.id, billingMonth: latestLock.billingMonth };
}
