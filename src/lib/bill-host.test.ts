import { describe, expect, it } from "vitest";
import { isBillHost } from "@/lib/bill-host";

describe("isBillHost", () => {
  it("recognises the bill domain, whatever its case or port", () => {
    expect(isBillHost("bill.bsmp.in")).toBe(true);
    expect(isBillHost("BILL.bsmp.in:443")).toBe(true);
  });

  it("leaves the office app and everything else alone", () => {
    expect(isBillHost("atmv2.bsmp.in")).toBe(false);
    expect(isBillHost("www.bsmp.in")).toBe(false);
    expect(isBillHost("localhost:3000")).toBe(false);
    expect(isBillHost(null)).toBe(false);
  });
});
