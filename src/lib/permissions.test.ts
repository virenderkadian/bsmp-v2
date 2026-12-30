import { describe, expect, it } from "vitest";
import { isAdminRole, recordableStatus } from "@/lib/permissions";

describe("isAdminRole", () => {
  it("is true only for ADMIN and SUPERADMIN", () => {
    expect(isAdminRole("ADMIN")).toBe(true);
    expect(isAdminRole("SUPERADMIN")).toBe(true);
    expect(isAdminRole("USER")).toBe(false);
    expect(isAdminRole(null)).toBe(false);
    expect(isAdminRole(undefined)).toBe(false);
  });
});

describe("recordableStatus", () => {
  it("forces a USER's payment to PENDING whatever was asked", () => {
    expect(recordableStatus("USER", "VERIFIED")).toBe("PENDING");
    expect(recordableStatus("USER", "PENDING")).toBe("PENDING");
  });

  it("keeps the requested status for admins", () => {
    expect(recordableStatus("ADMIN", "VERIFIED")).toBe("VERIFIED");
    expect(recordableStatus("SUPERADMIN", "PENDING")).toBe("PENDING");
  });
});
