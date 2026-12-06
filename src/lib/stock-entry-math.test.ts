import { describe, expect, it } from "vitest";
import type { ReconciliationCycle } from "@/lib/reconciliation";
import { cycleState, daySummary, matchVehicle, parseStockQty, previewCashSale, previewLine, rateForNewStock } from "./stock-entry-math";

type Line = ReconciliationCycle["products"][number];

const line = (overrides: Partial<Line> = {}): Line => ({
  productId: "milk",
  productName: "Milk",
  productShortName: "Milk",
  unit: "L",
  given: "180.000",
  eveningDelivered: "70.000",
  morningDelivered: "80.000",
  eveningByRoute: [],
  morningByRoute: [],
  returned: "10.000",
  leftover: "20.000",
  rate: "90.00",
  leftoverValue: "1800.00",
  stockSaved: true,
  ...overrides,
});

const route = (id: string, hasEntry = true) => ({ id, name: id, hasEntry, reassignedAway: false });

const cycle = (overrides: Partial<ReconciliationCycle> = {}): ReconciliationCycle => ({
  vehicleId: "v1",
  vehicleCode: "V01",
  vehicleName: "Vehicle 1",
  cycleDate: "2026-12-02",
  eveningDate: "2026-12-01",
  eveningRoutes: [route("pm")],
  morningRoutes: [route("am")],
  hasEveningEntry: true,
  hasMorningEntry: true,
  hasStockEntry: true,
  products: [line()],
  cashSaleAmount: "1800.00",
  paymentsReceived: "500.00",
  balance: "1300.00",
  ...overrides,
});

describe("parseStockQty", () => {
  it("tells an empty box from zero and rejects what is not a quantity", () => {
    expect(parseStockQty("")).toBeNull();
    expect(parseStockQty("0")).toBe(0);
    expect(parseStockQty(" 12.5 ")).toBe(12.5);
    expect(parseStockQty(".5")).toBe(0.5);
    for (const bad of ["-5", "+5", "1.2345", "abc", "1,2", "99999999"]) expect(parseStockQty(bad)).toBe("invalid");
  });
});

describe("previewLine and previewCashSale", () => {
  it("lays typed figures over the saved ones", () => {
    expect(previewLine(line(), { given: 200 })).toMatchObject({ leftover: 40, value: 3600 });
    expect(previewLine(line(), {})).toMatchObject({ leftover: 20, value: 1800 });
  });

  it("has no cash sale until there is stock", () => {
    const empty = cycle({ products: [line({ stockSaved: false, given: "0.000", returned: "0.000" })] });
    expect(previewCashSale(empty, () => ({}))).toBeNull();
    expect(previewCashSale(empty, () => ({ given: 200 }))).toBe(4500);
  });
});

describe("cycleState", () => {
  it("names the next thing to do", () => {
    expect(cycleState(cycle({ hasStockEntry: false })).kind).toBe("no-stock");
    expect(cycleState(cycle({ morningRoutes: [route("am", false)] }))).toMatchObject({ kind: "route-missing", entryDate: "2026-12-02" });
    expect(cycleState(cycle({ eveningRoutes: [route("pm", false)] }))).toMatchObject({ entryDate: "2026-12-01" });
    expect(cycleState(cycle())).toEqual({ kind: "collect", amount: 1300 });
    expect(cycleState(cycle({ cashSaleAmount: "-320.00", balance: "-320.00" })).kind).toBe("shortage");
    expect(cycleState(cycle({ balance: "0.00" })).kind).toBe("done");
  });

  it("totals only vehicles whose cash sale can be known", () => {
    expect(daySummary([cycle(), cycle({ hasStockEntry: false })])).toEqual({ toCollect: 1300, cashSale: 1800, handedIn: 500, ready: 1, open: 1 });
  });
});

describe("rateForNewStock", () => {
  const base = { today: "2026-12-03", currentRate: 90 };
  it("uses today's rate for today and later", () => {
    expect(rateForNewStock({ ...base, cycleDate: "2026-12-04", earlier: { cycleDate: "2026-12-02", rate: 80 } })).toBe(90);
  });
  it("uses the rate in force on a recent earlier day when catching up", () => {
    expect(rateForNewStock({ ...base, cycleDate: "2026-11-30", earlier: { cycleDate: "2026-11-29", rate: 80 } })).toBe(80);
    expect(rateForNewStock({ ...base, cycleDate: "2026-11-30", earlier: { cycleDate: "2026-10-01", rate: 70 } })).toBe(90);
    expect(rateForNewStock({ ...base, cycleDate: "2026-11-30" })).toBe(90);
  });
});

describe("matchVehicle", () => {
  const vehicles = [
    { code: "V01", name: "Vehicle 1" },
    { code: "V02", name: "Vehicle 2" },
    { code: "V12", name: "Vehicle 12" },
  ];
  it("matches a code, a number or a unique part", () => {
    expect(matchVehicle("v02", vehicles)?.name).toBe("Vehicle 2");
    expect(matchVehicle("1", vehicles)?.name).toBe("Vehicle 1");
    expect(matchVehicle("12", vehicles)?.name).toBe("Vehicle 12");
    expect(matchVehicle("vehicle", vehicles)).toBeNull();
    expect(matchVehicle("", vehicles)).toBeNull();
  });
});
