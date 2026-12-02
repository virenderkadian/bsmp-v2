import { describe, expect, it } from "vitest";
import { inDeliveryOrder, matchesSearch, routeSummaries, sharedNumberCustomers, totals, type ViewCustomer } from "@/app/whatsapp/consent-view";

const day = new Date("2026-12-01T00:00:00Z");

function customer(id: string, extra: Partial<ViewCustomer> = {}): ViewCustomer {
  return {
    id, code: id, name: `Name ${id}`, mobile: "9812345678", msisdn: "919812345678",
    optedInAt: day, deliveryOptedInAt: null, paymentOptedInAt: null,
    routeId: "r1", routeLabel: "R1", vehicleId: "v1", vehicleLabel: "V1", sequenceNo: 1, shift: "MORNING",
    ...extra,
  };
}

const none = { mobile: null, msisdn: "", optedInAt: null };

describe("consent view", () => {
  const list = [
    customer("a", { deliveryOptedInAt: day }),
    customer("b", { optedInAt: null, msisdn: "919800000000" }),
    customer("c", none),
    customer("d", { ...none, mobile: "123" }),
    customer("e", { ...none, routeId: "", routeLabel: "", sequenceNo: 0 }),
  ];

  it("splits customers into reachable, missing on a route and missing off every route", () => {
    expect(totals(list)).toEqual({ total: 5, reachable: 2, bills: 1, notAsked: 1, missingOnRoute: 2, missingNoRoute: 1, wrong: 1, delivery: 1, payment: 0 });
  });

  it("does not count updates for someone who cannot get bills", () => {
    expect(totals([customer("x", { ...none, deliveryOptedInAt: day })]).delivery).toBe(0);
  });

  it("lists only numbers used by more than one customer", () => {
    expect(sharedNumberCustomers([...list, customer("f")]).map((c) => c.id)).toEqual(["a", "f"]);
  });

  it("puts the route with most missing numbers first and no-route last", () => {
    const rows = routeSummaries([...list, customer("g", { routeId: "r2", routeLabel: "R2" })]);
    expect(rows.map((row) => [row.routeId, row.missing])).toEqual([["r1", 2], ["r2", 0], ["", 1]]);
    expect(rows[2].routeLabel).toBe("No route this month");
  });

  it("orders a route by delivery sequence and searches code, name or number", () => {
    expect(inDeliveryOrder([customer("b", { sequenceNo: 2 }), customer("a", { sequenceNo: 3 })]).map((c) => c.id)).toEqual(["b", "a"]);
    expect(matchesSearch(customer("abc"), "ABC")).toBe(true);
    expect(matchesSearch(customer("abc"), "98123")).toBe(true);
    expect(matchesSearch(customer("abc"), "zzz")).toBe(false);
  });
});
