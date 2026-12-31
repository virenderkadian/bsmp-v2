import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The office action reads the city and the signed-in user from the request;
// here they are the fixture's.
const ctx = vi.hoisted(() => ({ cityId: "", role: "ADMIN" as "ADMIN" | "USER" }));
vi.mock("@/lib/current-city", () => ({ getCurrentCityId: async () => ctx.cityId }));
vi.mock("@/lib/current-user", () => ({ getCurrentUser: async () => ({ fullName: "Test admin", role: ctx.role }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { setOffRouteBillStatus } from "@/app/monthly-bills/off-route/actions";
import { getOutstandingCustomers } from "@/lib/dashboard-outstanding";
import { getDriverDues } from "@/lib/driver-data";
import { getOffRouteDues } from "@/lib/off-route-dues";

// Customers who left every route but still owe, against the real dev database.
// Bill months sit far in the past and the "still on a route" sequence far in the
// future, so the test doesn't depend on today's date. Creates and removes its
// own city.
//
//   LEFT    LOCKED Oct 2025 bill: 900 delivered, 300 paid before the lock,
//           200 more paid after it → owes 400, on no route
//   STAYS   LOCKED Oct 2025 bill owing 700, but on a route in 2030 → the next
//           bill collects it, so it is not listed
//   GEN     GENERATED Oct 2025 bill owing 250, on no route

const db = new PrismaClient();
const suffix = Date.now().toString().slice(-8);
const billMonth = new Date("2025-10-01T00:00:00.000Z");

let cityId: string;
let vehicleId: string;
let routeId: string;
let left: string;
let stays: string;
let gen: string;
let leftBill: string;

describe("customers on no route who still owe (dev DB)", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    cityId = (await db.city.create({ data: { code: `OR${suffix}`, name: `Off Route Test ${suffix}` } })).id;
    ctx.cityId = cityId;
    vehicleId = (await db.vehicle.create({ data: { cityId, code: `OV-${suffix}`, name: "TEST VAN" } })).id;
    routeId = (await db.route.create({ data: { cityId, code: `OR1-${suffix}`, name: "Route one", shift: "MORNING", vehicleId } })).id;
    const customer = async (code: string, name: string) =>
      (await db.customer.create({ data: { cityId, code: `${code}-${suffix}`, name, openingBalance: 0 } })).id;
    left = await customer("OL", "101 LEFT COLONY");
    stays = await customer("OS", "102 STAYS COLONY");
    gen = await customer("OG", "103 GEN COLONY");

    const bill = (customerId: string, status: "LOCKED" | "GENERATED", deliveryAmount: number, paymentAmount: number) =>
      db.monthlyBill.create({
        data: {
          customerId,
          routeId,
          billingMonth: billMonth,
          status,
          openingBalance: 0,
          deliveryAmount,
          paymentAmount,
          closingBalance: deliveryAmount - paymentAmount,
        },
      });
    leftBill = (await bill(left, "LOCKED", 900, 300)).id;
    await bill(stays, "LOCKED", 700, 0);
    await bill(gen, "GENERATED", 250, 0);

    await db.payment.createMany({
      data: [
        { customerId: left, routeId, amount: 300, paymentDate: new Date("2025-10-20T00:00:00.000Z"), mode: "CASH", status: "VERIFIED" },
        { customerId: left, routeId, amount: 200, paymentDate: new Date("2025-11-05T00:00:00.000Z"), mode: "UPI", status: "VERIFIED" },
      ],
    });
    await db.monthlyRouteCustomerSequence.create({
      data: { routeId, customerId: stays, sequenceMonth: new Date("2030-01-01T00:00:00.000Z"), sequenceNo: 1 },
    });
  });

  afterAll(async () => {
    await db.payment.deleteMany({ where: { customer: { cityId } } });
    await db.monthlyBill.deleteMany({ where: { customer: { cityId } } });
    await db.monthlyRouteCustomerSequence.deleteMany({ where: { routeId } });
    await db.auditLog.deleteMany({ where: { cityId } });
    await db.customer.deleteMany({ where: { cityId } });
    await db.route.deleteMany({ where: { cityId } });
    await db.vehicle.deleteMany({ where: { cityId } });
    await db.businessProfile.deleteMany({ where: { cityId } });
    await db.city.delete({ where: { id: cityId } });
    await db.$disconnect();
  });

  it("shows them on the driver's dues screen at what they really owe", async () => {
    const dues = await getDriverDues(vehicleId, cityId);
    const customers = dues.routes.flatMap((route) => route.customers);
    expect(customers.map((customer) => [customer.customerId, customer.totalOutstanding, customer.offRoute]).sort()).toEqual(
      [
        [left, "400.00", true],
        [gen, "250.00", true],
      ].sort(),
    );
    expect(dues.grandTotalOutstanding).toBe("650.00");
  });

  it("shows them on the dashboard, flagged", async () => {
    const { rows, total } = await getOutstandingCustomers(cityId);
    expect(rows.map((row) => [row.customerId, row.outstanding, row.offRoute]).sort()).toEqual(
      [
        [left, 400, true],
        [gen, 250, true],
      ].sort(),
    );
    expect(total).toBe(650);
  });

  it("lists them, and only them, on the office page", async () => {
    const { rows, total } = await getOffRouteDues(cityId);
    expect(rows.map((row) => [row.customerId, row.billStatus, row.outstanding])).toEqual([
      [left, "LOCKED", 400],
      [gen, "GENERATED", 250],
    ]);
    expect(total).toBe(650);
  });

  it("lets an admin re-open and lock the bill without changing what is owed", async () => {
    ctx.role = "ADMIN";
    expect(await setOffRouteBillStatus({ billId: leftBill, status: "GENERATED" })).toMatchObject({ ok: true });
    const reopened = await db.monthlyBill.findUniqueOrThrow({ where: { id: leftBill } });
    // Re-opening counts every verified payment: 900 − 500.
    expect([reopened.status, Number(reopened.paymentAmount), Number(reopened.closingBalance)]).toEqual(["GENERATED", 500, 400]);
    expect((await getOffRouteDues(cityId)).rows.find((row) => row.customerId === left)).toMatchObject({ billStatus: "GENERATED", outstanding: 400 });

    expect(await setOffRouteBillStatus({ billId: leftBill, status: "LOCKED" })).toMatchObject({ ok: true });
    const relocked = await db.monthlyBill.findUniqueOrThrow({ where: { id: leftBill } });
    expect([relocked.status, Number(relocked.closingBalance)]).toEqual(["LOCKED", 400]);
    expect((await getOffRouteDues(cityId)).rows.find((row) => row.customerId === left)).toMatchObject({ billStatus: "LOCKED", outstanding: 400 });
  });

  it("refuses a status change from a non-admin", async () => {
    ctx.role = "USER";
    expect(await setOffRouteBillStatus({ billId: leftBill, status: "GENERATED" })).toMatchObject({ ok: false });
    expect((await db.monthlyBill.findUniqueOrThrow({ where: { id: leftBill } })).status).toBe("LOCKED");
    ctx.role = "ADMIN";
  });
});
