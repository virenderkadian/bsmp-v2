import "server-only";
import { customersOwingIncludingOffRoute } from "@/lib/customer-dues";
import { findOffRouteCandidates, loadDues } from "@/lib/dues-data";
import { withDbTimeout } from "@/lib/db-timeout";
import { prisma } from "@/lib/prisma";

// Who owes money right now, for the dashboard card and its list. It uses the same rule as the
// driver app's dues screen and the WhatsApp reminders (customer-dues.ts), so the card total,
// the list and those screens always agree. This is the position as of now, not as of the date
// picked on the dashboard: a past balance cannot be rebuilt from the bills kept.
//
// Customers who are on no route any more are included even when their last
// bill is LOCKED (no later bill will carry it), flagged offRoute.
export type OutstandingCustomer = {
  customerId: string;
  customerCode: string;
  customerName: string;
  routeId: string;
  routeLabel: string;
  vehicleId: string;
  vehicleLabel: string;
  outstanding: number;
  offRoute: boolean;
};

export async function getOutstandingCustomers(cityId: string): Promise<{ rows: OutstandingCustomer[]; total: number }> {
  const [candidateRows, offRouteIds] = await withDbTimeout(
    Promise.all([
      prisma.monthlyBill.findMany({
        where: { route: { cityId, isActive: true }, status: "GENERATED", closingBalance: { gt: 0 } },
        select: { customerId: true },
        distinct: ["customerId"],
      }),
      findOffRouteCandidates(cityId, { statuses: ["LOCKED"] }),
    ]),
    "Loading customers who owe",
    15_000,
  );
  const customerIds = [...new Set([...candidateRows.map((row) => row.customerId), ...offRouteIds])];
  if (customerIds.length === 0) {
    return { rows: [], total: 0 };
  }

  // Each customer's latest issued bill and their ledger totals, one row each
  // (dues-data.ts) — not every bill they ever had.
  const [{ issued, payments }, customers] = await withDbTimeout(
    Promise.all([
      loadDues(cityId, customerIds),
      prisma.customer.findMany({
        where: { id: { in: customerIds }, cityId },
        select: { id: true, code: true, name: true },
      }),
    ]),
    "Loading outstanding customers",
    20_000,
  );
  const routes = await withDbTimeout(
    prisma.route.findMany({
      where: { id: { in: [...new Set(issued.map((bill) => bill.routeId))] }, cityId },
      select: { id: true, isActive: true, code: true, name: true, vehicle: { select: { id: true, code: true, name: true } } },
    }),
    "Loading routes of outstanding customers",
    15_000,
  );
  const routeInfo = new Map(routes.map((route) => [route.id, route]));
  const customerById = new Map(customers.map((customer) => [customer.id, customer]));

  const rows: OutstandingCustomer[] = [];
  let total = 0;
  for (const [customerId, due] of customersOwingIncludingOffRoute(issued, payments)) {
    const route = routeInfo.get(due.bill.routeId);
    const customer = customerById.get(customerId);
    // The billing route must still be running, as on the driver dues list.
    if (!route?.isActive || !customer) continue;
    total += due.outstanding;
    rows.push({
      customerId,
      customerCode: customer.code,
      customerName: customer.name,
      routeId: due.bill.routeId,
      routeLabel: `${route.code} - ${route.name}`,
      vehicleId: route.vehicle.id,
      vehicleLabel: route.vehicle.name,
      outstanding: due.outstanding,
      offRoute: due.offRoute === true,
    });
  }
  rows.sort((a, b) => a.customerCode.localeCompare(b.customerCode, undefined, { numeric: true }));
  return { rows, total: Math.round(total * 100) / 100 };
}
