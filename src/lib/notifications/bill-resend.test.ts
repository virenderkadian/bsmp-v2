import { describe, expect, it } from "vitest";
import { belongsToBill, bulkBillDecision, nextBillMessageKey, resendBlockReason, suggestedDueDate, type BillMessageRow } from "./bill-resend";

const billId = "11111111-1111-1111-1111-111111111111";
const now = new Date("2027-01-05T10:00:00Z");
const row = (overrides: Partial<BillMessageRow>): BillMessageRow => ({
  dedupeKey: billId,
  status: "SENT",
  createdAt: new Date("2027-01-02T10:00:00Z"),
  dueDate: null,
  ...overrides,
});

describe("nextBillMessageKey", () => {
  it("uses the bill id for a bill never messaged, so a later bulk run skips it", () => {
    expect(nextBillMessageKey(billId, [])).toBe(billId);
  });

  it("numbers resends after the first message", () => {
    expect(nextBillMessageKey(billId, [row({})])).toBe(`${billId}:resend:1`);
    expect(nextBillMessageKey(billId, [row({}), row({ dedupeKey: `${billId}:resend:1` })])).toBe(`${billId}:resend:2`);
  });

  it("goes past the highest number even when an earlier resend is missing", () => {
    expect(nextBillMessageKey(billId, [row({}), row({ dedupeKey: `${billId}:resend:3` })])).toBe(`${billId}:resend:4`);
  });

  it("ignores another bill's rows", () => {
    const other = "22222222-2222-2222-2222-222222222222";
    expect(nextBillMessageKey(billId, [row({ dedupeKey: other }), row({ dedupeKey: `${other}:resend:5` })])).toBe(billId);
  });
});

describe("belongsToBill", () => {
  it("matches the first message and resends only", () => {
    expect(belongsToBill(billId, billId)).toBe(true);
    expect(belongsToBill(`${billId}:resend:2`, billId)).toBe(true);
    expect(belongsToBill(`reminder:${billId}:2027-01-05`, billId)).toBe(false);
  });
});

describe("resendBlockReason", () => {
  it("allows a resend of a bill sent days ago", () => {
    expect(resendBlockReason([row({})], now)).toBeNull();
  });

  it("refuses while a message for the bill is still waiting or sending", () => {
    expect(resendBlockReason([row({ status: "PENDING", createdAt: new Date("2027-01-01T00:00:00Z") })], now)).toMatch(/already waiting/);
    expect(resendBlockReason([row({ status: "SENDING" })], now)).toMatch(/already waiting/);
  });

  it("refuses a second send within 10 minutes of a sent one", () => {
    expect(resendBlockReason([row({ createdAt: new Date("2027-01-05T09:55:00Z") })], now)).toMatch(/10 minutes/);
    expect(resendBlockReason([row({ createdAt: new Date("2027-01-05T09:49:59Z") })], now)).toBeNull();
  });

  it("allows an immediate resend when the recent one failed or was cancelled", () => {
    expect(resendBlockReason([row({ status: "FAILED", createdAt: new Date("2027-01-05T09:59:00Z") })], now)).toBeNull();
    expect(resendBlockReason([row({ status: "CANCELLED", createdAt: new Date("2027-01-05T09:59:00Z") })], now)).toBeNull();
  });
});

describe("suggestedDueDate", () => {
  it("offers the latest message's date while it has not passed", () => {
    const rows = [
      row({ dueDate: "2027-01-10", createdAt: new Date("2027-01-02T00:00:00Z") }),
      row({ dueDate: "2027-01-15", createdAt: new Date("2027-01-04T00:00:00Z") }),
    ];
    expect(suggestedDueDate(rows, "2027-01-05")).toBe("2027-01-15");
    expect(suggestedDueDate(rows, "2027-01-15")).toBe("2027-01-15");
  });

  it("asks again once that date has passed or there was none", () => {
    expect(suggestedDueDate([row({ dueDate: "2027-01-04" })], "2027-01-05")).toBe("");
    expect(suggestedDueDate([row({})], "2027-01-05")).toBe("");
  });
});

describe("bulkBillDecision", () => {
  const options = { sendAgain: false, now };

  it("gives a bill never messaged its first message, keyed by the bill id", () => {
    expect(bulkBillDecision(billId, [], options)).toEqual({ key: billId, resend: false });
    // Another bill's messages don't count.
    expect(bulkBillDecision(billId, [row({ dedupeKey: "22222222-2222-2222-2222-222222222222" })], options)).toEqual({ key: billId, resend: false });
  });

  it("leaves an already-sent bill alone unless the run is a send-again", () => {
    expect(bulkBillDecision(billId, [row({})], options)).toEqual({ alreadySent: true });
    expect(bulkBillDecision(billId, [row({}), row({ dedupeKey: `${billId}:resend:1` })], { sendAgain: true, now })).toEqual({
      key: `${billId}:resend:2`,
      resend: true,
    });
  });

  it("holds the single-resend guards on a send-again", () => {
    expect(bulkBillDecision(billId, [row({ status: "PENDING" })], { sendAgain: true, now })).toMatchObject({ blocked: expect.stringMatching(/already waiting/) });
    expect(bulkBillDecision(billId, [row({ createdAt: new Date(now.getTime() - 60_000) })], { sendAgain: true, now })).toMatchObject({
      blocked: expect.stringMatching(/10 minutes/),
    });
  });
});
