import { describe, expect, it } from "vitest";
import {
  assignDayMessages,
  deliveryState,
  groupDeliveryRows,
  latestDayMessage,
  nextDeliveryAgainKey,
  parseDeliveryPickId,
  summarizeDeliveryMessages,
  stateFromOutbox,
  type DayMessage,
  type DeliveryStatusRow,
} from "@/lib/notifications/delivery-status";

const row = (over: Partial<DeliveryStatusRow>): DeliveryStatusRow => {
  const base = { customerId: "c", code: "C1", name: "N", routeId: "r1", routeLabel: "R1 - North", vehicleId: "v1", vehicleLabel: "V1 - Van", amount: 10, state: "NOT_SENT" as const, reason: "", ...over };
  return { pickId: `${base.customerId}:${base.routeId}`, ...base };
};

describe("delivery status board", () => {
  it("maps outbox statuses", () => {
    expect(stateFromOutbox(undefined)).toBe("NOT_SENT");
    expect(stateFromOutbox("PENDING")).toBe("QUEUED");
    expect(stateFromOutbox("SENDING")).toBe("QUEUED");
    expect(stateFromOutbox("SENT")).toBe("SENT");
    expect(stateFromOutbox("FAILED")).toBe("FAILED");
    expect(stateFromOutbox("CANCELLED")).toBe("CANCELLED");
  });

  it("groups by route with counts, and only NOT_SENT customers are sendable", () => {
    const groups = groupDeliveryRows(
      [
        row({ customerId: "a", code: "C2", state: "NOT_SENT" }),
        row({ customerId: "b", code: "C1", state: "SENT" }),
        row({ customerId: "c", code: "C3", state: "CANNOT", reason: "No delivery opt-in" }),
        row({ customerId: "d", code: "C4", state: "FAILED" }),
        row({ customerId: "e", code: "C5", routeId: "r2", routeLabel: "R2 - South", state: "NOT_SENT" }),
      ],
      "route",
    );
    expect(groups.map((g) => g.label)).toEqual(["R1 - North", "R2 - South"]);
    expect(groups[0].rows.map((r) => r.code)).toEqual(["C1", "C2", "C3", "C4"]);
    expect(groups[0].sendableIds).toEqual(["a:r1"]);
    expect(groups[0].counts).toMatchObject({ total: 4, sent: 1, notSent: 1, cannot: 1, failed: 1 });
  });

  it("groups by vehicle and puts customers without a route last", () => {
    const groups = groupDeliveryRows(
      [row({ customerId: "a" }), row({ customerId: "b", routeId: "", routeLabel: "", vehicleId: "", vehicleLabel: "" }), row({ customerId: "c", routeId: "r2", vehicleId: "v2", vehicleLabel: "V2 - Auto" })],
      "vehicle",
    );
    expect(groups.map((g) => g.label)).toEqual(["V1 - Van", "V2 - Auto", "No route"]);
  });

  it("summarises unsent messages per vehicle for the dashboard", () => {
    const summary = summarizeDeliveryMessages([
      row({ customerId: "a", state: "NOT_SENT" }),
      row({ customerId: "b", state: "NOT_SENT" }),
      row({ customerId: "c", state: "SENT" }),
      row({ customerId: "d", state: "FAILED", vehicleId: "v2", vehicleLabel: "V2 - Auto" }),
      row({ customerId: "e", state: "NOT_SENT", vehicleId: "v2", vehicleLabel: "V2 - Auto" }),
    ]);
    expect(summary).toMatchObject({ notSent: 3, failed: 1, queued: 0, delivered: 5 });
    expect(summary.vehicles).toEqual([{ label: "V1 - Van", notSent: 2 }, { label: "V2 - Auto", notSent: 1 }]);
  });

  it("gives a customer delivered on two routes a row, and a send, under each route", () => {
    const rows = [
      row({ customerId: "naveen", code: "C7", routeId: "m", routeLabel: "RTM - Morning", state: "SENT" }),
      row({ customerId: "naveen", code: "C7", routeId: "e", routeLabel: "RTE - Evening", state: "NOT_SENT" }),
    ];
    const byRoute = groupDeliveryRows(rows, "route");
    expect(byRoute.map((group) => [group.label, group.sendableIds])).toEqual([
      ["RTE - Evening", ["naveen:e"]],
      ["RTM - Morning", []],
    ]);
    // Same vehicle for both trips: both rows sit in the one vehicle group, still sent apart.
    const byVehicle = groupDeliveryRows(rows, "vehicle");
    expect(byVehicle).toHaveLength(1);
    expect(byVehicle[0].rows.map((r) => r.pickId)).toEqual(["naveen:e", "naveen:m"]);
    expect(byVehicle[0].sendableIds).toEqual(["naveen:e"]);
  });

  it("offers Send again only for deliveries changed after their message was sent", () => {
    const groups = groupDeliveryRows([row({ customerId: "a", state: "CHANGED" }), row({ customerId: "b", state: "SENT" })], "route");
    expect(groups[0].resendIds).toEqual(["a:r1"]);
    expect(groups[0].sendableIds).toEqual([]);
    expect(groups[0].counts).toMatchObject({ changed: 1, sent: 1 });
  });

  it("reads a pick id back, and refuses anything else", () => {
    const customerId = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
    const routeId = "6fa459ea-ee8a-3ca4-894e-db77e160355e";
    expect(parseDeliveryPickId(`${customerId}:${routeId}`)).toEqual({ customerId, routeId });
    expect(parseDeliveryPickId(customerId)).toBeNull();
    expect(parseDeliveryPickId(`${customerId}:x`)).toBeNull();
  });
});

describe("matching messages to deliveries", () => {
  const msg = (over: Partial<DayMessage>): DayMessage => ({ dedupeKey: "k", status: "SENT", createdAt: new Date("2027-01-02T08:00:00Z"), itemsText: "Milk 2 ltr = ₹120", amount: "120.00", ...over });
  const morning = { routeId: "m", baseKey: "delivered:2027-01-02:c:m", itemsText: "Milk 2 ltr = ₹120", amount: 120 };
  const evening = { routeId: "e", baseKey: "delivered:2027-01-02:c:e", itemsText: "Ghee 1 kg = ₹900", amount: 900 };
  const legacy = { key: "delivered:2027-01-02:c", wholeDayItemsText: "Milk 2 ltr = ₹120; Ghee 1 kg = ₹900" };

  it("puts each route's own messages, sent again ones included, on that route", () => {
    const assigned = assignDayMessages(
      [morning, evening],
      [msg({ dedupeKey: morning.baseKey }), msg({ dedupeKey: `${evening.baseKey}:again:1` }), msg({ dedupeKey: "delivered:2027-01-02:other:x" })],
      legacy,
    );
    expect(assigned.get("m")!.map((m) => m.dedupeKey)).toEqual([morning.baseKey]);
    expect(assigned.get("e")!.map((m) => m.dedupeKey)).toEqual([`${evening.baseKey}:again:1`]);
  });

  it("matches an old whole-day message to the morning delivery it described, leaving the evening one to send", () => {
    // Milk messaged in the morning under the old one-per-day key; ghee added in the evening.
    const assigned = assignDayMessages([morning, evening], [msg({ dedupeKey: legacy.key })], legacy);
    expect(assigned.get("m")).toHaveLength(1);
    expect(assigned.get("e")).toHaveLength(0);
    expect(deliveryState(latestDayMessage(assigned.get("m")!), morning)).toBe("SENT");
    expect(deliveryState(latestDayMessage(assigned.get("e")!), evening)).toBe("NOT_SENT");
  });

  it("counts an old message that listed the whole day as sent for every route", () => {
    const assigned = assignDayMessages([morning, evening], [msg({ dedupeKey: legacy.key, itemsText: legacy.wholeDayItemsText, amount: "1020.00" })], legacy);
    expect(deliveryState(latestDayMessage(assigned.get("m")!), morning)).toBe("SENT");
    expect(deliveryState(latestDayMessage(assigned.get("e")!), evening)).toBe("SENT");
  });

  it("gives an old message matching nothing to the first route of the day", () => {
    const assigned = assignDayMessages([morning, evening], [msg({ dedupeKey: legacy.key, itemsText: "Milk 1 ltr = ₹60", amount: "60.00" })], legacy);
    expect(assigned.get("m")).toHaveLength(1);
    expect(deliveryState(latestDayMessage(assigned.get("m")!), morning)).toBe("CHANGED");
  });

  it("marks a sent message CHANGED when the items or total differ, but leaves waiting or failed ones alone", () => {
    expect(deliveryState(undefined, morning)).toBe("NOT_SENT");
    expect(deliveryState(msg({}), morning)).toBe("SENT");
    expect(deliveryState(msg({ amount: "180.00" }), morning)).toBe("CHANGED");
    expect(deliveryState(msg({ itemsText: "Milk 3 ltr = ₹120" }), morning)).toBe("CHANGED");
    expect(deliveryState(msg({ status: "PENDING", amount: "180.00" }), morning)).toBe("QUEUED");
    expect(deliveryState(msg({ status: "FAILED", amount: "180.00" }), morning)).toBe("FAILED");
  });

  it("takes the newest message, and numbers a send-again one past any used", () => {
    const older = msg({ dedupeKey: "a", createdAt: new Date("2027-01-02T08:00:00Z") });
    const newer = msg({ dedupeKey: "b", createdAt: new Date("2027-01-02T18:00:00Z") });
    expect(latestDayMessage([newer, older])?.dedupeKey).toBe("b");
    expect(latestDayMessage([])).toBeUndefined();
    expect(nextDeliveryAgainKey("k", ["k"])).toBe("k:again:1");
    expect(nextDeliveryAgainKey("k", ["k", "k:again:1", "k:again:3"])).toBe("k:again:4");
    expect(nextDeliveryAgainKey("k", ["kx:again:9"])).toBe("k:again:1");
  });
});
