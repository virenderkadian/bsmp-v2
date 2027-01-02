import { describe, expect, it } from "vitest";
import {
  billIdOfMessage,
  billsToChange,
  billWhatsApp,
  compareDeskBills,
  countDeskBills,
  decidingMessages,
  groupByLastRoute,
  isMonthParam,
  matchesDeskFilters,
  needsPrintedBill,
  NO_DESK_FILTERS,
  parseBillIds,
  sumDeskBills,
  summariseRoutes,
  type BillMessage,
  type DeskBill,
} from "@/lib/billing-desk";

const at = (iso: string) => new Date(iso);
const message = (dedupeKey: string, status: BillMessage["status"], createdAt: string, extra: Partial<BillMessage> = {}): BillMessage => ({
  dedupeKey,
  status,
  createdAt: at(createdAt),
  sentAt: status === "SENT" ? at(createdAt) : null,
  lastError: null,
  ...extra,
});

const bill = (overrides: Partial<DeskBill> = {}): DeskBill => ({
  id: "b1",
  routeId: "r1",
  customerId: "c1",
  customerCode: "C001",
  customerName: "12 TEST COLONY",
  area: "Test Area",
  mobile: "9000000001",
  stop: 1,
  openingBalance: 100,
  deliveryAmount: 900,
  paymentAmount: 300,
  closingBalance: 700,
  status: "GENERATED",
  whatsApp: { state: "SENT", at: null, error: null },
  ...overrides,
});

describe("bill messages", () => {
  it("reads the bill id from a resend key", () => {
    expect(billIdOfMessage("abc")).toBe("abc");
    expect(billIdOfMessage("abc:resend:2")).toBe("abc");
  });

  it("keeps a bill as sent when a later resend failed", () => {
    const picked = decidingMessages([
      message("b1", "SENT", "2026-12-31T10:00:00Z"),
      message("b1:resend:1", "FAILED", "2027-01-01T10:00:00Z", { lastError: "Number not on WhatsApp" }),
    ]);
    expect(picked.get("b1")?.status).toBe("SENT");
  });

  it("takes the latest message when none was sent, ignoring withdrawn ones", () => {
    const picked = decidingMessages([
      message("b1", "FAILED", "2026-12-31T10:00:00Z"),
      message("b1:resend:1", "PENDING", "2027-01-01T09:00:00Z"),
      message("b1:resend:2", "CANCELLED", "2027-01-01T11:00:00Z"),
      message("b2", "CANCELLED", "2027-01-01T11:00:00Z"),
    ]);
    expect(picked.get("b1")?.status).toBe("PENDING");
    expect(picked.has("b2")).toBe(false);
  });
});

describe("WhatsApp state of a bill", () => {
  const reachable = { mobile: "98120 00001", whatsappOptInAt: at("2026-10-01T00:00:00Z") };

  it("follows the queue when there is a message", () => {
    expect(billWhatsApp(message("b1", "SENT", "2026-12-31T13:35:00Z"), reachable)).toEqual({ state: "SENT", at: "2026-12-31T13:35:00.000Z", error: null });
    expect(billWhatsApp(message("b1", "SENDING", "2026-12-31T13:35:00Z"), reachable).state).toBe("QUEUED");
    expect(billWhatsApp(message("b1", "FAILED", "2026-12-31T13:35:00Z", { lastError: "Bad number" }), reachable)).toMatchObject({ state: "FAILED", error: "Bad number" });
  });

  it("says why nothing was queued", () => {
    expect(billWhatsApp(undefined, { mobile: null, whatsappOptInAt: null }).state).toBe("NO_MOBILE");
    expect(billWhatsApp(undefined, { mobile: "12345", whatsappOptInAt: at("2026-10-01T00:00:00Z") }).state).toBe("NO_MOBILE");
    expect(billWhatsApp(undefined, { mobile: "9812000001", whatsappOptInAt: null }).state).toBe("NO_CONSENT");
    expect(billWhatsApp(undefined, reachable).state).toBe("NOT_SENT");
  });

  it("flags the bills that only reach the customer on paper", () => {
    expect(["NO_MOBILE", "NO_CONSENT", "FAILED"].every((state) => needsPrintedBill(state as never))).toBe(true);
    expect(["SENT", "QUEUED", "NOT_SENT"].some((state) => needsPrintedBill(state as never))).toBe(false);
  });
});

describe("totals and counts", () => {
  it("adds money without float drift", () => {
    const bills = Array.from({ length: 300 }, (_, index) =>
      bill({ id: `b${index}`, openingBalance: 0.1, deliveryAmount: 45.15, paymentAmount: 0.2, closingBalance: 45.05 }),
    );
    expect(sumDeskBills(bills)).toEqual({ count: 300, openingBalance: 30, deliveryAmount: 13545, paymentAmount: 60, closingBalance: 13515 });
  });

  it("is zero for no bills", () => {
    expect(sumDeskBills([])).toEqual({ count: 0, openingBalance: 0, deliveryAmount: 0, paymentAmount: 0, closingBalance: 0 });
  });

  it("counts statuses and WhatsApp states", () => {
    const counts = countDeskBills([
      bill({ status: "DRAFT", whatsApp: { state: "NO_MOBILE", at: null, error: null } }),
      bill({ status: "GENERATED", whatsApp: { state: "SENT", at: null, error: null } }),
      bill({ status: "LOCKED", whatsApp: { state: "FAILED", at: null, error: "x" } }),
      bill({ status: "LOCKED", whatsApp: { state: "QUEUED", at: null, error: null } }),
    ]);
    expect(counts).toEqual({ DRAFT: 1, GENERATED: 1, LOCKED: 2, sent: 1, queued: 1, failed: 1, toPrint: 2 });
  });

  it("summarises only routes with bills, in route order", () => {
    const summary = summariseRoutes(
      ["r2", "r1", "r3"],
      [bill({ id: "a", routeId: "r1", closingBalance: 10.1 }), bill({ id: "b", routeId: "r2" }), bill({ id: "c", routeId: "r1", closingBalance: 0.2 })],
    );
    expect(summary.map((line) => [line.routeId, line.bills.length, line.totals.closingBalance])).toEqual([
      ["r2", 1, 700],
      ["r1", 2, 10.3],
    ]);
  });
});

describe("filters and order", () => {
  it("filters by status, WhatsApp state, minimum closing and search", () => {
    const b = bill({ closingBalance: 150, whatsApp: { state: "NO_MOBILE", at: null, error: null } });
    expect(matchesDeskFilters(b, NO_DESK_FILTERS)).toBe(true);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, status: "LOCKED" })).toBe(false);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, whatsApp: "PRINT" })).toBe(true);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, whatsApp: "SENT" })).toBe(false);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, minClosing: "100" })).toBe(true);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, minClosing: "151" })).toBe(false);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, minClosing: "abc" })).toBe(true);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, search: "test col" })).toBe(true);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, search: "9000000001" })).toBe(true);
    expect(matchesDeskFilters(b, { ...NO_DESK_FILTERS, search: "nobody" })).toBe(false);
  });

  it("sorts by route, then stop, with unsequenced customers last", () => {
    const order = new Map([["r1", 0], ["r2", 1]]);
    const sorted = [
      bill({ id: "x", routeId: "r2", stop: 1 }),
      bill({ id: "y", routeId: "r1", stop: null, customerName: "A" }),
      bill({ id: "z", routeId: "r1", stop: 2 }),
      bill({ id: "w", routeId: "r1", stop: 1 }),
    ].sort(compareDeskBills(order));
    expect(sorted.map((b) => b.id)).toEqual(["w", "z", "y", "x"]);
  });
});

describe("status changes", () => {
  const bills = [
    { id: "d", status: "DRAFT" as const },
    { id: "g", status: "GENERATED" as const },
    { id: "l", status: "LOCKED" as const },
  ];

  it("leaves locked bills alone in a bulk reopen", () => {
    expect(billsToChange(bills, "GENERATED", true)).toEqual({ change: ["d"], skippedLocked: 1, unchanged: 1 });
    expect(billsToChange(bills, "DRAFT", true)).toEqual({ change: ["g"], skippedLocked: 1, unchanged: 1 });
  });

  it("locks in bulk, and reopens one locked bill on its own", () => {
    expect(billsToChange(bills, "LOCKED", true)).toEqual({ change: ["d", "g"], skippedLocked: 0, unchanged: 1 });
    expect(billsToChange([{ id: "l", status: "LOCKED" }], "GENERATED", false)).toEqual({ change: ["l"], skippedLocked: 0, unchanged: 0 });
  });
});

describe("customers on no route", () => {
  it("groups by last route and sums each group in paise", () => {
    const groups = groupByLastRoute([
      { routeLabel: "R2", vehicleLabel: "V2", outstanding: 0.1 },
      { routeLabel: "R1", vehicleLabel: "V1", outstanding: 100 },
      { routeLabel: "R2", vehicleLabel: "V2", outstanding: 0.2 },
    ]);
    expect(groups.map((group) => [group.label, group.rows.length, group.total])).toEqual([
      ["R1", 1, 100],
      ["R2", 2, 0.3],
    ]);
  });
});

describe("print parameters", () => {
  const id = "11111111-2222-3333-4444-555555555555";

  it("keeps only real bill ids, once each", () => {
    expect(parseBillIds(`${id}, ${id},nope,,'; drop`)).toEqual([id]);
    expect(parseBillIds(undefined)).toEqual([]);
  });

  it("accepts only a YYYY-MM month", () => {
    expect(isMonthParam("2027-01")).toBe(true);
    expect(isMonthParam("2027-13")).toBe(false);
    expect(isMonthParam("Jan 2027")).toBe(false);
    expect(isMonthParam(undefined)).toBe(false);
  });
});
