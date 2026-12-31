import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The office actions read the city from the request; here it is the fixture's.
const ctx = vi.hoisted(() => ({ cityId: "" }));
vi.mock("@/lib/current-city", () => ({ getCurrentCityId: async () => ctx.cityId }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { getDriverSheet, saveDriverLine, searchDriverExtraCustomers, getDriverExtraCard } from "@/lib/driver-data";
import { removeExtraDeliveryAction, saveDailyEntry, saveExtraDeliveryAction } from "@/app/daily-entry/actions";

// Extra deliveries against the real dev database: a customer who is not on a
// route's sequence, delivered by that route's vehicle. Two vehicles, each with
// one morning route and one customer of its own. Creates and removes its own
// city.

const db = new PrismaClient();
const DATE = "2027-02-10";
const day = new Date(`${DATE}T00:00:00.000Z`);
const month = new Date("2027-02-01T00:00:00.000Z");
const suffix = Date.now().toString().slice(-8);

let cityId: string;
let vehicle1: string;
let vehicle2: string;
let route1: string; // vehicle 1's route, customer A
let route2: string; // vehicle 2's route, customer B
let milk: string;
let curd: string;
let customerA: string;
let customerB: string;

const linesOn = (routeId: string) =>
  db.dailyRouteEntryLine.findMany({
    where: { entry: { routeId, entryDate: day } },
    select: { customerId: true, isExtra: true, sequenceNo: true, productEntries: { select: { productId: true, quantity: true } } },
  });

beforeAll(async () => {
  const city = await db.city.create({ data: { code: `XD${suffix}`, name: `Extra Test ${suffix}` } });
  cityId = city.id;
  ctx.cityId = cityId;
  vehicle1 = (await db.vehicle.create({ data: { cityId, code: `XV1-${suffix}`, name: "MANDEEP" } })).id;
  vehicle2 = (await db.vehicle.create({ data: { cityId, code: `XV2-${suffix}`, name: "RAMESH" } })).id;
  route1 = (await db.route.create({ data: { cityId, code: `XR1-${suffix}`, name: "Route one", shift: "MORNING", vehicleId: vehicle1 } })).id;
  route2 = (await db.route.create({ data: { cityId, code: `XR2-${suffix}`, name: "Route two", shift: "MORNING", vehicleId: vehicle2 } })).id;
  milk = (await db.product.create({ data: { cityId, code: `XM-${suffix}`, name: "Buffalo Milk", unit: "ltr", defaultRate: 70, showInDailyEntry: true } })).id;
  curd = (await db.product.create({ data: { cityId, code: `XC-${suffix}`, name: "Curd", unit: "kg", defaultRate: 100, showInDailyEntry: true } })).id;
  customerA = (await db.customer.create({ data: { cityId, code: `XA-${suffix}`, name: "1105 TEST COLONY", mobile: `98120${suffix.slice(-5)}`, openingBalance: 0 } })).id;
  customerB = (await db.customer.create({ data: { cityId, code: `XB-${suffix}`, name: "Other customer", openingBalance: 0 } })).id;
  await db.monthlyRouteCustomerSequence.createMany({
    data: [
      { routeId: route1, customerId: customerA, sequenceMonth: month, sequenceNo: 1 },
      { routeId: route2, customerId: customerB, sequenceMonth: month, sequenceNo: 1 },
    ],
  });
});

beforeEach(async () => {
  await db.dailyRouteEntryLineProduct.deleteMany({ where: { line: { entry: { routeId: { in: [route1, route2] } } } } });
  await db.dailyRouteEntryLine.deleteMany({ where: { entry: { routeId: { in: [route1, route2] } } } });
  await db.dailyRouteEntry.deleteMany({ where: { routeId: { in: [route1, route2] } } });
  await db.monthlyBill.deleteMany({ where: { customerId: { in: [customerA, customerB] } } });
});

afterAll(async () => {
  await db.dailyRouteEntryLineProduct.deleteMany({ where: { line: { entry: { routeId: { in: [route1, route2] } } } } });
  await db.dailyRouteEntryLine.deleteMany({ where: { entry: { routeId: { in: [route1, route2] } } } });
  await db.dailyRouteEntry.deleteMany({ where: { routeId: { in: [route1, route2] } } });
  await db.monthlyBill.deleteMany({ where: { customerId: { in: [customerA, customerB] } } });
  await db.monthlyRouteCustomerSequence.deleteMany({ where: { routeId: { in: [route1, route2] } } });
  await db.auditLog.deleteMany({ where: { cityId } });
  await db.customerProductRecentOrder.deleteMany({ where: { customer: { cityId } } });
  await db.customer.deleteMany({ where: { cityId } });
  await db.product.deleteMany({ where: { cityId } });
  await db.route.deleteMany({ where: { cityId } });
  await db.vehicle.deleteMany({ where: { cityId } });
  await db.city.delete({ where: { id: cityId } });
  await db.$disconnect();
});

const extra = (products: Array<{ productId: string; quantity: number; rateSnapshot: number }>) => ({
  skipped: false,
  products,
  extra: true,
});

// Each case makes many round trips to the remote dev database.
describe("extra deliveries from the driver app", { timeout: 30_000 }, () => {
  it("saves on the delivering vehicle's route, shows as an extra, and notes it on the customer's own route", async () => {
    // Vehicle 2 covers customer A (normally vehicle 1's) with 1 kg curd.
    const saved = await saveDriverLine(vehicle2, cityId, route2, customerA, DATE, extra([{ productId: curd, quantity: 1, rateSnapshot: 100 }]));
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.customer.extra?.usualRoute).toBe(`XR1-${suffix} · MANDEEP`);

    const lines = await linesOn(route2);
    expect(lines).toEqual([expect.objectContaining({ customerId: customerA, isExtra: true, sequenceNo: 0 })]);
    const entry = await db.dailyRouteEntry.findFirstOrThrow({ where: { routeId: route2, entryDate: day } });
    expect(entry.vehicleId).toBe(vehicle2);

    const sheet2 = await getDriverSheet(vehicle2, cityId, route2, DATE);
    expect(sheet2?.customers.map((c) => c.customerId)).toEqual([customerB]);
    expect(sheet2?.extras?.map((c) => c.customerId)).toEqual([customerA]);
    expect(sheet2?.extras?.[0].products.find((p) => p.productId === curd)?.deliveredQty).toBe("1");

    // Vehicle 1's driver sees it on customer A's own stop.
    const sheet1 = await getDriverSheet(vehicle1, cityId, route1, DATE);
    expect(sheet1?.customers[0].elsewhereToday).toEqual([{ routeCode: `XR2-${suffix}`, vehicleName: "RAMESH", items: "1 kg Curd" }]);
  });

  it("handles a split: 1.5 ltr from the own vehicle and 1 kg from another on the same day", async () => {
    await saveDriverLine(vehicle1, cityId, route1, customerA, DATE, { skipped: false, products: [{ productId: milk, quantity: 1.5, rateSnapshot: 70 }] });
    await saveDriverLine(vehicle2, cityId, route2, customerA, DATE, extra([{ productId: curd, quantity: 1, rateSnapshot: 100 }]));

    const own = await linesOn(route1);
    const other = await linesOn(route2);
    expect(own).toEqual([expect.objectContaining({ customerId: customerA, isExtra: false })]);
    expect(Number(own[0].productEntries[0].quantity)).toBe(1.5);
    expect(other).toEqual([expect.objectContaining({ customerId: customerA, isExtra: true })]);
  });

  it("refuses an off-route customer without the extra flag, a skipped extra, and an extra for someone on the route", async () => {
    const plain = await saveDriverLine(vehicle2, cityId, route2, customerA, DATE, { skipped: false, products: [] });
    expect(plain).toMatchObject({ ok: false, error: expect.stringMatching(/isn't on this route/) });

    const skipped = await saveDriverLine(vehicle2, cityId, route2, customerA, DATE, { ...extra([]), skipped: true });
    expect(skipped).toMatchObject({ ok: false, error: expect.stringMatching(/can't be skipped/) });

    const card = await getDriverExtraCard(vehicle2, cityId, route2, DATE, customerB);
    expect(card).toMatchObject({ ok: false, status: 409 });

    expect(await linesOn(route2)).toEqual([]);
  });

  it("lets the driver edit an extra down to 0, keeping a trace, but never removes it", async () => {
    await saveDriverLine(vehicle2, cityId, route2, customerA, DATE, extra([{ productId: curd, quantity: 1, rateSnapshot: 100 }]));
    const edited = await saveDriverLine(vehicle2, cityId, route2, customerA, DATE, extra([{ productId: curd, quantity: 0, rateSnapshot: 100 }]));
    expect(edited.ok).toBe(true);

    const lines = await linesOn(route2);
    expect(lines).toHaveLength(1);
    expect(lines[0].productEntries.map((row) => Number(row.quantity))).toEqual([0]);
  });

  it("refuses when the customer's bill for the month is already issued", async () => {
    await db.monthlyBill.create({
      data: { customerId: customerA, routeId: route1, billingMonth: month, openingBalance: 0, deliveryAmount: 0, paymentAmount: 0, closingBalance: 0, status: "LOCKED" },
    });
    const result = await saveDriverLine(vehicle2, cityId, route2, customerA, DATE, extra([{ productId: curd, quantity: 1, rateSnapshot: 100 }]));
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/locked/) });
  });

  it("searches the whole city and says who is already on the route", async () => {
    const results = await searchDriverExtraCustomers(vehicle2, cityId, route2, DATE, "1105");
    expect(results).toEqual([
      expect.objectContaining({
        customerId: customerA,
        onThisRoute: false,
        usualRoute: `XR1-${suffix} · MANDEEP`,
        usualShift: "MORNING",
        mobile: `98120${suffix.slice(-5)}`,
      }),
    ]);

    // A driver can also find the customer by their mobile number.
    const byMobile = await searchDriverExtraCustomers(vehicle2, cityId, route2, DATE, `98120${suffix.slice(-5)}`);
    expect(byMobile?.map((result) => result.customerId)).toEqual([customerA]);

    const own = await searchDriverExtraCustomers(vehicle2, cityId, route2, DATE, "Other");
    expect(own?.[0]).toMatchObject({ customerId: customerB, onThisRoute: true });

    // Not this vehicle's route.
    expect(await searchDriverExtraCustomers(vehicle1, cityId, route2, DATE, "1105")).toBeNull();
  });
});

describe("extra deliveries in office Daily Entry", { timeout: 30_000 }, () => {
  const gridSave = (routeId: string, lines: Array<{ customerId: string; sequenceNo: number; qty: number }>) => {
    const form = new FormData();
    form.set("routeId", routeId);
    form.set("entryDate", DATE);
    form.set("notes", "");
    for (const line of lines) {
      form.append("customerId", line.customerId);
      form.append("sequenceNo", String(line.sequenceNo));
      form.append("remarks", "");
      form.append("productId", milk);
      form.append("productCustomerId", line.customerId);
      form.append("quantity", String(line.qty));
      form.append("rateSnapshot", "70");
    }
    return saveDailyEntry(undefined, form);
  };

  it("keeps an extra when the route's grid is saved again", async () => {
    await saveDriverLine(vehicle2, cityId, route2, customerA, DATE, extra([{ productId: curd, quantity: 1, rateSnapshot: 100 }]));
    const result = await gridSave(route2, [{ customerId: customerB, sequenceNo: 1, qty: 2 }]);
    expect(result.status).toBe("success");

    const lines = await linesOn(route2);
    expect(lines.map((line) => [line.customerId, line.isExtra]).sort()).toEqual(
      [
        [customerA, true],
        [customerB, false],
      ].sort(),
    );
  });

  it("keeps the line of a customer taken off the sequence after it was saved, as an extra", async () => {
    await gridSave(route1, [{ customerId: customerA, sequenceNo: 1, qty: 1 }]);
    await db.monthlyRouteCustomerSequence.updateMany({ where: { routeId: route1, customerId: customerA }, data: { status: "INACTIVE" } });
    try {
      // The grid no longer lists customer A; another (empty) save must not delete their 1 ltr.
      const placeholder = await db.customer.create({ data: { cityId, code: `XP-${suffix}`, name: "Placeholder", openingBalance: 0 } });
      await db.monthlyRouteCustomerSequence.create({ data: { routeId: route1, customerId: placeholder.id, sequenceMonth: month, sequenceNo: 2 } });
      await gridSave(route1, [{ customerId: placeholder.id, sequenceNo: 2, qty: 0 }]);

      const kept = (await linesOn(route1)).find((line) => line.customerId === customerA);
      expect(kept).toMatchObject({ isExtra: true });
      expect(Number(kept?.productEntries[0].quantity)).toBe(1);
      await db.monthlyRouteCustomerSequence.deleteMany({ where: { customerId: placeholder.id } });
      await db.dailyRouteEntryLine.deleteMany({ where: { customerId: placeholder.id } });
      await db.customer.delete({ where: { id: placeholder.id } });
    } finally {
      await db.monthlyRouteCustomerSequence.updateMany({ where: { routeId: route1, customerId: customerA }, data: { status: "ACTIVE" } });
    }
  });

  it("adds, edits and removes an extra from the office", async () => {
    const added = await saveExtraDeliveryAction({ routeId: route2, entryDate: DATE, customerId: customerA, products: [{ productId: milk, quantity: 2, rateSnapshot: 70 }] });
    expect(added.status).toBe("success");
    const edited = await saveExtraDeliveryAction({ routeId: route2, entryDate: DATE, customerId: customerA, products: [{ productId: milk, quantity: 3, rateSnapshot: 70 }] });
    expect(edited.status).toBe("success");
    expect(Number((await linesOn(route2))[0].productEntries[0].quantity)).toBe(3);

    const onRoute = await saveExtraDeliveryAction({ routeId: route2, entryDate: DATE, customerId: customerB, products: [{ productId: milk, quantity: 1, rateSnapshot: 70 }] });
    expect(onRoute).toMatchObject({ status: "error", message: expect.stringMatching(/already on this route/) });

    const removed = await removeExtraDeliveryAction({ routeId: route2, entryDate: DATE, customerId: customerA });
    expect(removed.status).toBe("success");
    expect(await linesOn(route2)).toEqual([]);
  });
});
