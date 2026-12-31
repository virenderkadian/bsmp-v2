import "server-only";
import { offRouteCustomersOwing } from "@/lib/customer-dues";
import { withDbTimeout } from "@/lib/db-timeout";
import { findOffRouteCandidates, loadDues } from "@/lib/dues-data";
import { prisma } from "@/lib/prisma";

// Customers who are on no route any more but still owe on their last bill: the
// office "Not on any route" list. Same amounts as the dashboard and the driver
// dues screen (customer-dues.ts), so the three agree.
export type OffRouteDueRow = {
  customerId: string;
  customerCode: string;
  customerName: string;
  area: string | null;
  mobile: string | null;
  isActive: boolean;
  billId: string;
  billMonth: string; // YYYY-MM
  billStatus: "GENERATED" | "LOCKED";
  routeLabel: string;
  vehicleLabel: string;
  outstanding: number;
};

export async function getOffRouteDues(cityId: string): Promise<{ rows: OffRouteDueRow[]; total: number }> {
  const customerIds = await withDbTimeout(
    findOffRouteCandidates(cityId, { statuses: ["GENERATED", "LOCKED"] }),
    "Loading customers not on any route",
    15_000,
  );
  if (customerIds.length === 0) return { rows: [], total: 0 };

  const [{ issued, payments }, customers] = await withDbTimeout(
    Promise.all([
      loadDues(cityId, customerIds),
      prisma.customer.findMany({
        where: { id: { in: customerIds }, cityId },
        select: { id: true, code: true, name: true, area: true, mobile: true, isActive: true },
      }),
    ]),
    "Loading dues of customers not on any route",
    20_000,
  );
  const owing = offRouteCustomersOwing(issued, payments);
  const routes = await prisma.route.findMany({
    where: { id: { in: [...new Set([...owing.values()].map((due) => due.bill.routeId))] }, cityId },
    select: { id: true, code: true, name: true, vehicle: { select: { name: true } } },
  });
  const routeById = new Map(routes.map((route) => [route.id, route]));
  const customerById = new Map(customers.map((customer) => [customer.id, customer]));

  const rows: OffRouteDueRow[] = [];
  let total = 0;
  for (const [customerId, due] of owing) {
    const customer = customerById.get(customerId);
    const route = routeById.get(due.bill.routeId);
    if (!customer || !route) continue;
    total += due.outstanding;
    rows.push({
      customerId,
      customerCode: customer.code,
      customerName: customer.name,
      area: customer.area,
      mobile: customer.mobile,
      isActive: customer.isActive,
      billId: due.bill.billId,
      billMonth: due.bill.month,
      billStatus: due.bill.status,
      routeLabel: `${route.code} - ${route.name}`,
      vehicleLabel: route.vehicle.name,
      outstanding: due.outstanding,
    });
  }
  rows.sort((a, b) => b.outstanding - a.outstanding || a.customerCode.localeCompare(b.customerCode, undefined, { numeric: true }));
  return { rows, total: Math.round(total * 100) / 100 };
}
