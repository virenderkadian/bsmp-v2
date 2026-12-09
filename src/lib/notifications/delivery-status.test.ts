import { describe, expect, it } from "vitest";
import { groupDeliveryRows, summarizeDeliveryMessages, stateFromOutbox, type DeliveryStatusRow } from "@/lib/notifications/delivery-status";

const row = (over: Partial<DeliveryStatusRow>): DeliveryStatusRow => ({
  customerId: "c", code: "C1", name: "N", routeId: "r1", routeLabel: "R1 - North", vehicleId: "v1", vehicleLabel: "V1 - Van",
  amount: 10, state: "NOT_SENT", reason: "", ...over,
});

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
    expect(groups[0].sendableIds).toEqual(["a"]);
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
});
