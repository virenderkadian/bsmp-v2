// What the Consent tab shows, worked out from the customer list. Kept apart from the
// component so the counting rules can be tested directly.

export type ViewCustomer = {
  id: string;
  code: string;
  name: string;
  mobile: string | null;
  // The number WhatsApp would use, blank when there is no usable one.
  msisdn: string;
  optedInAt: Date | null;
  deliveryOptedInAt: Date | null;
  paymentOptedInAt: Date | null;
  routeId: string;
  routeLabel: string;
  vehicleId: string;
  vehicleLabel: string;
  // Delivery order on the route, 0 when on no route this month.
  sequenceNo: number;
  // MORNING or EVENING, blank when on no route.
  shift: string;
};

export const isReachable = (customer: ViewCustomer) => customer.msisdn !== "";
// Something is saved, but WhatsApp cannot use it.
export const isWrongNumber = (customer: ViewCustomer) => !isReachable(customer) && Boolean(customer.mobile?.trim());
export const canGetBills = (customer: ViewCustomer) => isReachable(customer) && Boolean(customer.optedInAt);

export function totals(customers: ViewCustomer[]) {
  const unreachable = customers.filter((customer) => !isReachable(customer));
  const bills = customers.filter(canGetBills);

  return {
    total: customers.length,
    reachable: customers.length - unreachable.length,
    bills: bills.length,
    notAsked: customers.filter((customer) => isReachable(customer) && !customer.optedInAt).length,
    missingOnRoute: unreachable.filter((customer) => customer.routeId).length,
    missingNoRoute: unreachable.filter((customer) => !customer.routeId).length,
    wrong: customers.filter(isWrongNumber).length,
    delivery: bills.filter((customer) => customer.deliveryOptedInAt).length,
    payment: bills.filter((customer) => customer.paymentOptedInAt).length,
  };
}

// Customers whose number is also on another customer's record.
export function sharedNumberCustomers(customers: ViewCustomer[]): ViewCustomer[] {
  const uses = new Map<string, number>();
  for (const customer of customers) {
    if (customer.msisdn) uses.set(customer.msisdn, (uses.get(customer.msisdn) ?? 0) + 1);
  }

  return customers
    .filter((customer) => (uses.get(customer.msisdn) ?? 0) > 1)
    .sort((a, b) => a.msisdn.localeCompare(b.msisdn) || a.code.localeCompare(b.code));
}

export type RouteSummary = {
  routeId: string;
  routeLabel: string;
  vehicleId: string;
  vehicleLabel: string;
  total: number;
  reachable: number;
  missing: number;
  delivery: number;
  payment: number;
};

// One line per route, the most missing numbers first. Customers on no route this month
// are one line of their own, always last.
export function routeSummaries(customers: ViewCustomer[]): RouteSummary[] {
  const byRoute = new Map<string, ViewCustomer[]>();
  for (const customer of customers) {
    const list = byRoute.get(customer.routeId);
    if (list) list.push(customer);
    else byRoute.set(customer.routeId, [customer]);
  }

  return [...byRoute.entries()]
    .map(([routeId, members]) => {
      const counts = totals(members);
      return {
        routeId,
        routeLabel: members[0].routeLabel || "No route this month",
        vehicleId: members[0].vehicleId,
        vehicleLabel: members[0].vehicleLabel,
        total: counts.total,
        reachable: counts.reachable,
        missing: counts.total - counts.reachable,
        delivery: counts.delivery,
        payment: counts.payment,
      };
    })
    .sort((a, b) => Number(!a.routeId) - Number(!b.routeId) || b.missing - a.missing || a.routeLabel.localeCompare(b.routeLabel));
}

export function inDeliveryOrder<T extends ViewCustomer>(customers: T[]): T[] {
  return [...customers].sort((a, b) => a.sequenceNo - b.sequenceNo || a.code.localeCompare(b.code));
}

export function matchesSearch(customer: ViewCustomer, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;

  return (
    customer.code.toLowerCase().includes(needle) ||
    customer.name.toLowerCase().includes(needle) ||
    (customer.mobile ?? "").includes(needle)
  );
}
