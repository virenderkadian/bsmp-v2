import { describe, expect, it } from "vitest";
import {
  getCityCustomerLedger,
  getLedgerForCustomers,
  getSingleCustomerLedger,
  receivedAgainstOpenBill,
  type CustomerLedger,
} from "@/lib/bill-ledger";

describe("receivedAgainstOpenBill", () => {
  it("is 0 for a customer with no ledger entry", () => {
    expect(receivedAgainstOpenBill(undefined)).toBe(0);
  });

  it("returns all verified payments when nothing is locked yet", () => {
    const ledger: CustomerLedger = { totalVerified: 600, lockedPaid: 0 };
    expect(receivedAgainstOpenBill(ledger)).toBe(600);
  });

  it("subtracts payments already frozen into locked bills", () => {
    // 600 collected total, 600 frozen into last month's locked bill → the open
    // bill has collected nothing new yet.
    const ledger: CustomerLedger = { totalVerified: 600, lockedPaid: 600 };
    expect(receivedAgainstOpenBill(ledger)).toBe(0);
  });

  it("counts only the post-lock collections against the open bill", () => {
    // June locked with 600 paid; then 400 more comes in for July.
    const ledger: CustomerLedger = { totalVerified: 1000, lockedPaid: 600 };
    expect(receivedAgainstOpenBill(ledger)).toBe(400);
  });

  it("never goes negative if locked total somehow exceeds verified total", () => {
    const ledger: CustomerLedger = { totalVerified: 500, lockedPaid: 600 };
    expect(receivedAgainstOpenBill(ledger)).toBe(0);
  });
});

// The ledger is summed in Postgres (groupBy / aggregate). These stubs stand in
// for Prisma and check the mapping from its result shape back to CustomerLedger.
describe("getCityCustomerLedger", () => {
  it("merges per-customer payment and locked-bill sums, treating null sums as 0", async () => {
    const calls: unknown[] = [];
    const client = {
      payment: {
        groupBy: async (args: unknown) => {
          calls.push(args);
          return [
            { customerId: "a", _sum: { amount: "1000.50" } },
            { customerId: "b", _sum: { amount: null } },
          ];
        },
      },
      monthlyBill: {
        groupBy: async (args: unknown) => {
          calls.push(args);
          return [
            { customerId: "a", _sum: { paymentAmount: "600" } },
            { customerId: "c", _sum: { paymentAmount: "250" } },
          ];
        },
      },
    };

    const ledger = await getCityCustomerLedger(client as never, "city-1");

    expect(ledger.get("a")).toEqual({ totalVerified: 1000.5, lockedPaid: 600 });
    expect(ledger.get("b")).toEqual({ totalVerified: 0, lockedPaid: 0 });
    expect(ledger.get("c")).toEqual({ totalVerified: 0, lockedPaid: 250 });
    expect(receivedAgainstOpenBill(ledger.get("a"))).toBe(400.5);
    // Both queries stay scoped to the city and to the right statuses.
    expect(calls).toEqual([
      { by: ["customerId"], where: { status: "VERIFIED", route: { cityId: "city-1" } }, _sum: { amount: true } },
      { by: ["customerId"], where: { status: "LOCKED", route: { cityId: "city-1" } }, _sum: { paymentAmount: true } },
    ]);
  });
});

describe("getSingleCustomerLedger", () => {
  it("returns one customer's sums, scoped to customer and city", async () => {
    const wheres: unknown[] = [];
    const client = {
      payment: {
        aggregate: async (args: { where: unknown }) => {
          wheres.push(args.where);
          return { _sum: { amount: "900" } };
        },
      },
      monthlyBill: {
        aggregate: async (args: { where: unknown }) => {
          wheres.push(args.where);
          return { _sum: { paymentAmount: null } };
        },
      },
    };

    const ledger = await getSingleCustomerLedger(client as never, "city-1", "cust-9");

    expect(ledger).toEqual({ totalVerified: 900, lockedPaid: 0 });
    expect(wheres).toEqual([
      { status: "VERIFIED", customerId: "cust-9", route: { cityId: "city-1" } },
      { status: "LOCKED", customerId: "cust-9", route: { cityId: "city-1" } },
    ]);
  });
});

describe("getLedgerForCustomers", () => {
  it("adds the customer list to both queries, and skips the DB for an empty list", async () => {
    const wheres: unknown[] = [];
    const client = {
      payment: { groupBy: async (args: { where: unknown }) => { wheres.push(args.where); return [{ customerId: "a", _sum: { amount: "50" } }]; } },
      monthlyBill: { groupBy: async (args: { where: unknown }) => { wheres.push(args.where); return []; } },
    };

    expect((await getLedgerForCustomers(client as never, "city-1", [])).size).toBe(0);
    expect(wheres).toEqual([]);

    const ledger = await getLedgerForCustomers(client as never, "city-1", ["a", "b"]);
    expect(ledger.get("a")).toEqual({ totalVerified: 50, lockedPaid: 0 });
    expect(wheres).toEqual([
      { status: "VERIFIED", route: { cityId: "city-1" }, customerId: { in: ["a", "b"] } },
      { status: "LOCKED", route: { cityId: "city-1" }, customerId: { in: ["a", "b"] } },
    ]);
  });
});
