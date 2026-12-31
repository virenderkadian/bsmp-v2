import { describe, expect, it } from "vitest";
import { describeItems, extraProductRows, normaliseExtraSearch, pickUsualRoute } from "./extra-delivery-rules";

describe("extraProductRows", () => {
  const milk = "milk";
  const curd = "curd";

  it("stores only real quantities on a first save", () => {
    expect(
      extraProductRows(
        [
          { productId: milk, quantity: 2, rateSnapshot: 60 },
          { productId: curd, quantity: 0, rateSnapshot: 90 },
        ],
        new Map(),
      ),
    ).toEqual([{ productId: milk, quantity: 2, rateSnapshot: 60 }]);
  });

  it("keeps an explicit 0 when a driver corrects a real quantity down to 0", () => {
    expect(extraProductRows([{ productId: milk, quantity: 0, rateSnapshot: 60 }], new Map([[milk, 2]]))).toEqual([
      { productId: milk, quantity: 0, rateSnapshot: 60 },
    ]);
  });

  it("drops negative or repeated products", () => {
    expect(
      extraProductRows(
        [
          { productId: milk, quantity: -1, rateSnapshot: 60 },
          { productId: curd, quantity: 1, rateSnapshot: 90 },
          { productId: curd, quantity: 5, rateSnapshot: 90 },
        ],
        new Map(),
      ),
    ).toEqual([{ productId: curd, quantity: 1, rateSnapshot: 90 }]);
  });
});

describe("pickUsualRoute", () => {
  const morning = { routeCode: "S09M", vehicleName: "MANDEEP", shift: "MORNING" as const, billsHere: false };
  const evening = { routeCode: "S09E", vehicleName: "MANDEEP", shift: "EVENING" as const, billsHere: true };

  it("shows the one route a customer is on, with its shift", () => {
    expect(pickUsualRoute([{ ...morning, billsHere: true }])).toEqual({ label: "S09M · MANDEEP", shift: "MORNING" });
  });

  it("shows only the billing route when the customer runs on both shifts", () => {
    expect(pickUsualRoute([morning, evening])).toEqual({ label: "S09E · MANDEEP", shift: "EVENING" });
  });

  it("falls back to the first route when none is marked as billing", () => {
    expect(pickUsualRoute([morning, { ...evening, billsHere: false }])).toEqual({ label: "S09M · MANDEEP", shift: "MORNING" });
  });

  it("leaves out a missing vehicle and is null when on no route", () => {
    expect(pickUsualRoute([{ ...morning, vehicleName: null }])?.label).toBe("S09M");
    expect(pickUsualRoute([])).toBeNull();
  });
});

describe("describeItems", () => {
  it("lists delivered items and leaves out zeros", () => {
    expect(
      describeItems([
        { name: "Curd", quantity: 1, unit: "kg" },
        { name: "Buffalo Milk", quantity: 1.5, unit: "ltr" },
        { name: "Paneer", quantity: 0, unit: "kg" },
      ]),
    ).toBe("1 kg Curd, 1.5 ltr Buffalo Milk");
  });
});

describe("normaliseExtraSearch", () => {
  it("needs at least two characters", () => {
    expect(normaliseExtraSearch(" 1 ")).toBeNull();
    expect(normaliseExtraSearch("  11  05 ")).toBe("11 05");
  });

  it("caps very long input", () => {
    expect(normaliseExtraSearch("x".repeat(100))?.length).toBe(40);
  });
});
