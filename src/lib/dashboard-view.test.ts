import { describe, expect, it } from "vitest";
import type { VehicleBalanceRow } from "@/lib/dashboard";
import { attentionItems, buildVehicleRows, cashPosition, owedByRoute, sameRoutesAverage, trendDays } from "@/lib/dashboard-view";

const route = (routeId: string, vehicleId: string, hasEntryToday: boolean) => ({
  routeId, routeCode: routeId, routeName: routeId, shift: "MORNING" as const,
  vehicleId, vehicleCode: vehicleId, vehicleName: vehicleId, hasEntryToday,
});
const cash = (vehicleId: string, over: Partial<VehicleBalanceRow>): VehicleBalanceRow => ({
  vehicleId, vehicleCode: vehicleId, vehicleName: vehicleId, cashSale: "0.00", received: "0.00", balance: "0.00",
  reconciled: true, hasStock: true, ...over,
});
const bills = { month: "2026-11", label: "November", issued: 3, locked: 3, awaitingLock: 0, draft: 0, dueAtClose: "0.00" };

describe("dashboard vehicles", () => {
  const rows = buildVehicleRows({
    routeReadiness: [route("a", "v1", true), route("b", "v2", true), route("c", "v3", false), route("d", "v4", true)],
    routeSummary: [],
    vehicleBalances: [
      cash("v1", { cashSale: "-320.00", balance: "-320.00" }),
      cash("v2", { cashSale: "2640.00", received: "1500.00", balance: "1140.00" }),
      // Unreconciled: its nonsense cash figure must not reach any total.
      cash("v3", { cashSale: "-9000.00", balance: "-9000.00", reconciled: false, hasStock: false }),
      cash("v4", {}),
    ],
  });

  it("states where each vehicle stands", () => {
    expect(rows.map((row) => row.status.label)).toEqual(["Shortage", "Cash pending", "Not started", "Settled"]);
    expect(rows[2].cashSale).toBeNull();
    expect(cashPosition(rows)).toEqual({ vehicles: 3, sale: 2320, received: 1500, toGo: 820, shortage: 320 });
  });

  it("lists what needs doing, each with somewhere to go", () => {
    const items = attentionItems({ today: "2026-12-02", previousMonthBills: bills }, rows, (value) => String(value));
    expect(items.map((item) => [item.key, item.href])).toEqual([
      ["routes", "/daily-entry?routeId=c&entryDate=2026-12-02"],
      ["shortage-v1", "/reconciliation?cycleDate=2026-12-02#vehicle-v1"],
      ["cash-v2", "/reconciliation?cycleDate=2026-12-02&pay=v2#vehicle-v2"],
      ["reconciliation", "/reconciliation?cycleDate=2026-12-02"],
    ]);
  });
});

describe("dashboard comparisons", () => {
  const total = (routeId: string, date: string, quantity: number) => ({ routeId, date, quantity, value: quantity * 10 });
  const totals = [total("a", "2026-12-02", 5), total("a", "2026-12-01", 10), total("a", "2026-11-30", 20), total("b", "2026-12-01", 99)];

  it("compares only the routes entered on the day", () => {
    expect(sameRoutesAverage(totals, "2026-12-02")).toBe(150);
    expect(sameRoutesAverage(totals, "2026-11-01")).toBeNull();
  });

  it("covers fourteen days and averages the earlier ones that had deliveries", () => {
    const { days, average } = trendDays(totals, "2026-12-02");
    expect(days).toHaveLength(14);
    expect(days[13]).toEqual({ date: "2026-12-02", quantity: 5 });
    expect(average).toBe((109 + 20) / 2);
  });

  it("ranks routes by what is owed", () => {
    const owed = (routeId: string, outstanding: number) => ({ customerId: `${routeId}${outstanding}`, customerCode: "c", customerName: "n", routeId, routeLabel: routeId, vehicleId: "v", vehicleLabel: "v", outstanding, offRoute: false });
    expect(owedByRoute([owed("a", 10), owed("b", 50), owed("a", 15)])).toMatchObject({ routes: [{ routeId: "b" }, { routeId: "a", total: 25, count: 2 }], biggest: 50, topTen: 75 });
  });
});
