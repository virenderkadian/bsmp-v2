import { describe, expect, it } from "vitest";
import { buildTrendData, buildVehicleDays, changePercent, periodWindow, resolvePeriodEnd, summariseTrends, type TrendInput } from "./sales-trends-math";

const delivery = (date: string, shift: "MORNING" | "EVENING", routeId: string, quantity: number, extra: Partial<TrendInput["deliveries"][number]> = {}) => ({
  date,
  shift,
  routeId,
  vehicleId: "v1",
  productId: "milk",
  quantity,
  value: quantity * 60,
  loadedQuantity: quantity,
  ...extra,
});

function input(overrides: Partial<TrendInput> = {}): TrendInput {
  return {
    vehicles: [{ id: "v1", name: "Vehicle 1", isActive: true }],
    routes: [
      { id: "am", label: "R1", shift: "MORNING", vehicleId: "v1", firstEntry: "2026-11-01" },
      { id: "pm", label: "R2", shift: "EVENING", vehicleId: "v1", firstEntry: "2026-11-01" },
    ],
    products: [
      { id: "milk", name: "Milk", unit: "L", defaultRate: 70, reconciles: true },
      { id: "curd", name: "Curd", unit: "kg", defaultRate: 90, reconciles: false },
    ],
    // The cycle of 10 Nov: the evening of the 9th and the morning of the 10th.
    deliveries: [delivery("2026-11-09", "EVENING", "pm", 40), delivery("2026-11-10", "MORNING", "am", 50)],
    stock: [{ date: "2026-11-10", vehicleId: "v1", productId: "milk", given: 100, returned: 4, rate: 60 }],
    deposits: [{ date: "2026-11-10", vehicleId: "v1", amount: 200 }],
    ...overrides,
  };
}

describe("periodWindow", () => {
  it("compares with the same number of days just before", () => {
    expect(periodWindow("7", "2026-12-02")).toEqual({ from: "2026-11-26", to: "2026-12-02", previousFrom: "2026-11-19", previousTo: "2026-11-25", length: 7 });
    expect(periodWindow("month", "2026-12-03")).toMatchObject({ from: "2026-12-01", previousFrom: "2026-11-28", previousTo: "2026-11-30", length: 3 });
  });
});

describe("buildVehicleDays", () => {
  it("is complete only with stock and every route of the cycle", () => {
    expect(buildVehicleDays(input(), ["2026-11-10"])[0].complete).toBe(true);
    expect(buildVehicleDays(input({ stock: [] }), ["2026-11-10"])[0]).toMatchObject({ complete: false, hasStock: false });
    const noEvening = buildVehicleDays(input({ deliveries: [delivery("2026-11-10", "MORNING", "am", 50)] }), ["2026-11-10"])[0];
    expect(noEvening.missing).toEqual([{ routeId: "pm", label: "R2", entryDate: "2026-11-09" }]);
  });

  it("does not expect a route before its first entry, or one that ran on another vehicle", () => {
    const routes = [...input().routes, { id: "new", label: "R3", shift: "MORNING" as const, vehicleId: "v1", firstEntry: "2026-11-20" }];
    expect(buildVehicleDays(input({ routes }), ["2026-11-10"])[0].complete).toBe(true);
    const elsewhere = [delivery("2026-11-09", "EVENING", "pm", 40, { vehicleId: "v2" }), delivery("2026-11-10", "MORNING", "am", 50)];
    expect(buildVehicleDays(input({ deliveries: elsewhere }), ["2026-11-10"])[0].missing).toEqual([]);
  });
});

describe("resolvePeriodEnd", () => {
  it("includes today only once it is complete", () => {
    expect(resolvePeriodEnd(input(), "2026-11-10", "2026-11-10")).toBe("2026-11-10");
    expect(resolvePeriodEnd(input({ stock: [] }), "2026-11-10", "2026-11-10")).toBe("2026-11-09");
    expect(resolvePeriodEnd(input({ stock: [] }), "2026-11-05", "2026-11-10")).toBe("2026-11-05");
  });
});

describe("buildTrendData and summariseTrends", () => {
  it("adds delivered sale on its date and cash sale on the cycle date at the stock's rate", () => {
    const view = summariseTrends(buildTrendData(input(), "7", "2026-11-10"), "");
    // 100 given − 40 evening − 50 morning − 4 returned = 6 L at ₹60.
    expect(view.totals).toEqual({ quantity: 90, value: 5400, cashQuantity: 6, cashValue: 360 });
    expect(view.series.delivered.slice(-2)).toEqual([2400, 3000]);
    expect(view.series.cash.slice(-2)).toEqual([0, 360]);
    expect(view.vehicles[0]).toMatchObject({ sale: 5760, share: 100, notHandedIn: 160, shortage: 0 });
  });

  it("leaves cash out of an incomplete day and counts it as incomplete", () => {
    const data = buildTrendData(input({ stock: [] }), "7", "2026-11-10");
    expect(summariseTrends(data, "").totals.cashValue).toBe(0);
    expect(data.incomplete.map((day) => day.date)).toContain("2026-11-10");
  });

  it("reads a negative leftover as a shortage", () => {
    const short = input({ stock: [{ date: "2026-11-10", vehicleId: "v1", productId: "milk", given: 92, returned: 4, rate: null }] });
    const vehicle = summariseTrends(buildTrendData(short, "7", "2026-11-10"), "").vehicles[0];
    expect(vehicle.shortage).toBe(140);
    expect(vehicle.totals.cashValue).toBe(-140);
  });

  it("subtracts only what was loaded, not skipped lines, from the stock", () => {
    const skipped = input({ deliveries: [delivery("2026-11-09", "EVENING", "pm", 40), delivery("2026-11-10", "MORNING", "am", 50, { loadedQuantity: 45 })] });
    expect(summariseTrends(buildTrendData(skipped, "7", "2026-11-10"), "").totals.cashQuantity).toBe(11);
  });

  it("filters to one product without mixing units, and compares with the period before", () => {
    const deliveries = [...input().deliveries, delivery("2026-11-10", "MORNING", "am", 3, { productId: "curd", value: 270 }), delivery("2026-11-02", "MORNING", "am", 45)];
    const data = buildTrendData(input({ deliveries }), "7", "2026-11-10");
    const curd = summariseTrends(data, "curd");
    expect(curd.sale).toBe(270);
    expect(curd.products).toHaveLength(1);
    expect(curd.previousSale).toBe(0);
    const milk = summariseTrends(data, "milk");
    expect(milk.products[0]).toMatchObject({ quantity: 96, previousQuantity: 45, unit: "L" });
  });

  it("has no percentage when there is nothing earlier", () => {
    expect(changePercent(10, 0)).toBeNull();
    expect(changePercent(90, 100)).toBe(-10);
  });
});
