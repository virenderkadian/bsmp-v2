import type { PaymentStatus, UserRole } from "@prisma/client";

// Who may do what. Pure (no DB, no Next) so the rules are unit-tested; the
// server-side guards that apply them live in src/lib/current-user.ts.
//
// The roles, as documented on `enum UserRole` in prisma/schema.prisma:
//   USER        — daily operations: entry, sequence, recording payments, viewing/printing bills.
//   ADMIN       — plus money-affecting decisions: masters and rates, bill generate/lock/revert,
//                 verifying/editing payments, business profile, the Accounting side.
//   SUPERADMIN  — plus cities, users, archive.

export const ADMIN_ROLES: readonly UserRole[] = ["ADMIN", "SUPERADMIN"];

export function isAdminRole(role: UserRole | null | undefined): boolean {
  return role != null && ADMIN_ROLES.includes(role);
}

// The status a payment recorded by this role is allowed to get. A USER's
// payment is always PENDING: recording money is their job, confirming it is
// an admin's (the same reason driver-app payments start PENDING). An admin's
// requested status is kept.
export function recordableStatus(role: UserRole, requested: PaymentStatus): PaymentStatus {
  return isAdminRole(role) ? requested : "PENDING";
}
