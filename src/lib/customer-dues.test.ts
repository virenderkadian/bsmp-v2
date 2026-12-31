import { describe, expect, it } from "vitest";
import { customersOwing, customersOwingIncludingOffRoute, offRouteCustomersOwing, outstandingOnBill, type CustomerPayments, type IssuedBill, currentBalance, type BalanceBill } from "@/lib/customer-dues";

const bill = (over: Partial<IssuedBill> & Pick<IssuedBill, "month">): IssuedBill => ({
  billId: `bill-${over.month}`, customerId: "c1", routeId: "r1", status: "GENERATED", paymentAmount: 0, closingBalance: 0, ...over,
});
const none = new Map<string, CustomerPayments>();

describe("customersOwing", () => {
  it("counts only the latest bill, not the sum of every unpaid month", () => {
    // ROHTAKCID0142 in production: Sep closed at 5277.50, Oct opened with it.
    const owing = customersOwing([
      bill({ month: "2026-09", closingBalance: 5277.5 }),
      bill({ month: "2026-10", closingBalance: 7742.5 }),
    ], none);
    expect(owing.get("c1")?.outstanding).toBe(7742.5);
    expect(owing.get("c1")?.bill.billId).toBe("bill-2026-10");
  });

  it("ignores an older unpaid bill once a later bill shows the customer settled", () => {
    const owing = customersOwing([
      bill({ month: "2026-08", closingBalance: 2155 }),
      bill({ month: "2026-09", status: "LOCKED", closingBalance: 0 }),
      bill({ month: "2026-10", closingBalance: 127.5 }),
    ], none);
    expect(owing.get("c1")?.outstanding).toBe(127.5);
  });

  it("does not collect on a locked latest bill", () => {
    expect(customersOwing([bill({ month: "2026-10", status: "LOCKED", closingBalance: 900 })], none).size).toBe(0);
  });

  it("puts the customer on the route of the latest bill", () => {
    const owing = customersOwing([
      bill({ month: "2026-09", routeId: "r-old", closingBalance: 300 }),
      bill({ month: "2026-10", routeId: "r-new", closingBalance: 500 }),
    ], none);
    expect(owing.get("c1")?.bill.routeId).toBe("r-new");
  });

  it("subtracts money verified after the bill was generated", () => {
    const payments = new Map([["c1", { totalVerified: 1500, lockedPaid: 500 }]]);
    // 1000 received against the open bill, 400 of it already in the bill.
    const owing = customersOwing([bill({ month: "2026-10", paymentAmount: 400, closingBalance: 3000 })], payments);
    expect(owing.get("c1")?.outstanding).toBe(2400);
  });

  it("drops a customer whose later payments cover the balance", () => {
    const payments = new Map([["c1", { totalVerified: 800, lockedPaid: 0 }]]);
    expect(customersOwing([bill({ month: "2026-10", closingBalance: 800 })], payments).size).toBe(0);
  });

  it("does not subtract payments the bill already contains", () => {
    const payments = new Map([["c1", { totalVerified: 4040, lockedPaid: 0 }]]);
    const owing = customersOwing([bill({ month: "2026-10", paymentAmount: 4040, closingBalance: 127.5 })], payments);
    expect(owing.get("c1")?.outstanding).toBe(127.5);
  });

  it("takes only post-lock receipts off a locked bill", () => {
    // 2000 verified in all; 1800 is frozen into the locked bill, 200 arrived after.
    const locked = bill({ month: "2026-09", status: "LOCKED", paymentAmount: 1800, closingBalance: 900 });
    expect(outstandingOnBill(locked, { totalVerified: 2000, lockedPaid: 1800 })).toBe(700);
  });

  it("keeps customers separate", () => {
    const owing = customersOwing([
      bill({ month: "2026-10", closingBalance: 100 }),
      bill({ month: "2026-10", customerId: "c2", billId: "b2", closingBalance: 200 }),
    ], none);
    expect([...owing.keys()].sort()).toEqual(["c1", "c2"]);
  });
});

describe("currentBalance (customer profile outstanding)", () => {
  const bill = (over: Partial<BalanceBill>): BalanceBill => ({
    month: "2026-11",
    status: "GENERATED",
    paymentAmount: 0,
    closingBalance: 0,
    ...over,
  });

  it("does not take a GENERATED bill's own payments off twice (real case: fully paid bill)", () => {
    // Nov bill: delivery 28,645, paid 28,645, closing 0. Old profile showed −28,645.
    const payments = { totalVerified: 28645, lockedPaid: 0 };
    expect(currentBalance([bill({ paymentAmount: 28645, closingBalance: 0 })], payments, 0)).toBe(0);
  });

  it("keeps a GENERATED bill's balance when nothing new was paid (real case: 405 left)", () => {
    const payments = { totalVerified: 48130, lockedPaid: 32130 };
    expect(currentBalance([bill({ paymentAmount: 16000, closingBalance: 405 })], payments, 0)).toBe(405);
  });

  it("takes off money verified after the bill was generated", () => {
    const payments = { totalVerified: 1300, lockedPaid: 0 };
    expect(currentBalance([bill({ paymentAmount: 1000, closingBalance: 500 })], payments, 0)).toBe(200);
  });

  it("for a LOCKED latest bill, takes off everything received since the lock", () => {
    const payments = { totalVerified: 1000, lockedPaid: 600 };
    expect(currentBalance([bill({ status: "LOCKED", paymentAmount: 600, closingBalance: 900 })], payments, 0)).toBe(500);
  });

  it("treats a DRAFT (reverted) bill like GENERATED", () => {
    const payments = { totalVerified: 1000, lockedPaid: 0 };
    expect(currentBalance([bill({ status: "DRAFT", paymentAmount: 1000, closingBalance: 250 })], payments, 0)).toBe(250);
  });

  it("ignores a CANCELLED newer bill and uses the latest real one", () => {
    const payments = { totalVerified: 0, lockedPaid: 0 };
    const bills = [
      bill({ month: "2026-12", status: "CANCELLED", closingBalance: 9999 }),
      bill({ month: "2026-11", closingBalance: 700 }),
    ];
    expect(currentBalance(bills, payments, 0)).toBe(700);
  });

  it("with no bill, uses the customer's opening balance less everything received", () => {
    expect(currentBalance([], { totalVerified: 300, lockedPaid: 0 }, 1000)).toBe(700);
    expect(currentBalance([], undefined, 1000)).toBe(1000);
  });

  it("can go negative when the customer paid in advance", () => {
    const payments = { totalVerified: 800, lockedPaid: 0 };
    expect(currentBalance([bill({ status: "LOCKED", paymentAmount: 0, closingBalance: 500 })], payments, 0)).toBe(-300);
  });
});

describe("customers on no route (customersOwingIncludingOffRoute)", () => {
  const paid = (totalVerified: number, lockedPaid: number) => new Map<string, CustomerPayments>([["c1", { totalVerified, lockedPaid }]]);

  it("collects a locked bill once the customer is on no route", () => {
    const owing = customersOwingIncludingOffRoute(
      [bill({ month: "2026-10", status: "LOCKED", closingBalance: 900, onLaterRoute: false })],
      none,
    );
    expect(owing.get("c1")).toMatchObject({ outstanding: 900, offRoute: true });
  });

  it("leaves a locked bill alone while the customer is still on a route (the next bill collects it)", () => {
    const bills = [bill({ month: "2026-11", status: "LOCKED", closingBalance: 900, onLaterRoute: true })];
    expect(customersOwingIncludingOffRoute(bills, none).size).toBe(0);
    // Unknown is treated as still on a route, never as owing.
    expect(customersOwingIncludingOffRoute([bill({ month: "2026-11", status: "LOCKED", closingBalance: 900 })], none).size).toBe(0);
  });

  it("takes off money received after the lock, never the bill's raw closing balance", () => {
    // The locked bill froze 300 of the 1,000 received; 500 came in after it.
    const owing = customersOwingIncludingOffRoute(
      [bill({ month: "2026-10", status: "LOCKED", paymentAmount: 300, closingBalance: 900, onLaterRoute: false })],
      paid(800, 300),
    );
    expect(owing.get("c1")?.outstanding).toBe(400);
  });

  it("drops the customer once money received after the lock covers it", () => {
    const bills = [bill({ month: "2026-10", status: "LOCKED", paymentAmount: 300, closingBalance: 900, onLaterRoute: false })];
    expect(customersOwingIncludingOffRoute(bills, paid(1200, 300)).size).toBe(0);
  });

  it("marks a generated bill as off route too, without changing its amount", () => {
    const owing = customersOwingIncludingOffRoute(
      [bill({ month: "2026-10", status: "GENERATED", closingBalance: 450, onLaterRoute: false })],
      none,
    );
    expect(owing.get("c1")).toMatchObject({ outstanding: 450, offRoute: true });
  });

  it("goes by the latest bill only", () => {
    const owing = customersOwingIncludingOffRoute(
      [
        bill({ month: "2026-09", status: "LOCKED", closingBalance: 700, onLaterRoute: false }),
        bill({ month: "2026-10", status: "LOCKED", closingBalance: 0, onLaterRoute: false }),
      ],
      none,
    );
    expect(owing.size).toBe(0);
  });

  it("lists only off-route customers for the office list", () => {
    const owing = offRouteCustomersOwing(
      [
        bill({ customerId: "c1", month: "2026-10", status: "LOCKED", closingBalance: 900, onLaterRoute: false }),
        bill({ customerId: "c2", billId: "b2", month: "2026-12", status: "GENERATED", closingBalance: 300, onLaterRoute: true }),
      ],
      none,
    );
    expect([...owing.keys()]).toEqual(["c1"]);
  });
});
