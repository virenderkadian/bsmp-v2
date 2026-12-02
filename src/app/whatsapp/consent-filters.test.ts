import { describe, expect, it } from "vitest";
import { activeFilterKeys, applyFilters, NO_FILTERS } from "@/app/whatsapp/consent-filters";
import type { ViewCustomer } from "@/app/whatsapp/consent-view";

const day = new Date("2026-12-01T00:00:00Z");
const customer = (id: string, extra: Partial<ViewCustomer> = {}): ViewCustomer => ({
  id, code: id, name: id, mobile: "9812345678", msisdn: "919812345678",
  optedInAt: day, deliveryOptedInAt: null, paymentOptedInAt: null,
  routeId: "r1", routeLabel: "R1", vehicleId: "v1", vehicleLabel: "V1", sequenceNo: 1, shift: "MORNING",
  ...extra,
});

describe("consent filters", () => {
  const list = [
    customer("on", { deliveryOptedInAt: day }),
    customer("evening", { shift: "EVENING", routeId: "r2", vehicleId: "v2" }),
    customer("empty", { mobile: null, msisdn: "", optedInAt: null }),
    customer("wrong", { mobile: "12", msisdn: "", optedInAt: null }),
  ];
  const ids = (filters: Partial<typeof NO_FILTERS>, shared = new Set<string>()) =>
    applyFilters(list, { ...NO_FILTERS, ...filters }, shared).map((c) => c.id);

  it("passes everyone with no filter", () => {
    expect(ids({})).toHaveLength(4);
    expect(activeFilterKeys(NO_FILTERS)).toEqual([]);
  });

  it("narrows by route, vehicle and shift", () => {
    expect(ids({ routeId: "r2" })).toEqual(["evening"]);
    expect(ids({ vehicleId: "v2" })).toEqual(["evening"]);
    expect(ids({ shift: "EVENING" })).toEqual(["evening"]);
  });

  it("narrows by the state of the number", () => {
    expect(ids({ number: "missing" })).toEqual(["empty", "wrong"]);
    expect(ids({ number: "wrong" })).toEqual(["wrong"]);
    expect(ids({ number: "shared" }, new Set(["on"]))).toEqual(["on"]);
  });

  it("combines message filters", () => {
    expect(ids({ bills: "on", delivery: "off" })).toEqual(["evening"]);
    expect(ids({ delivery: "on" })).toEqual(["on"]);
    expect(ids({ bills: "off" })).toEqual(["empty", "wrong"]);
  });
});
