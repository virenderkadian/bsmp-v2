// Extra deliveries: a delivery to a customer who is not on the route's monthly
// sequence (a one-off, a morning customer served in the evening, or a vehicle
// covering for another). Pure rules only, so they can be tested without a
// database. The database side is src/lib/extra-deliveries.ts.

export type ExtraProductInput = { productId: string; quantity: number; rateSnapshot: number };

// The product rows to store for an extra line. A quantity of 0 is how a driver
// takes back an extra entered by mistake (drivers cannot remove one), so a
// product that had a real quantity and is now 0 keeps an explicit 0 row: the
// correction stays visible instead of silently vanishing. A product that was
// never anything but 0 is not stored, the same as a normal Daily Entry save.
export function extraProductRows(
  products: ExtraProductInput[],
  previousQtyByProduct: Map<string, number>,
): ExtraProductInput[] {
  const seen = new Set<string>();
  const rows: ExtraProductInput[] = [];
  for (const product of products) {
    if (seen.has(product.productId)) continue;
    seen.add(product.productId);
    if (!Number.isFinite(product.quantity) || product.quantity < 0) continue;
    if (product.quantity > 0 || (previousQtyByProduct.get(product.productId) ?? 0) > 0) {
      rows.push({ productId: product.productId, quantity: product.quantity, rateSnapshot: product.rateSnapshot });
    }
  }
  return rows;
}

export type UsualRoute = { label: string; shift: "MORNING" | "EVENING" };

// Where the customer is normally delivered this month, as ONE route: the one
// their bill is on (billsHere) when they run on both shifts, otherwise the
// first given. Label is "S09M · MANDEEP"; the shift is kept apart so the app
// can show it bold. Null when they are on no route's sequence at all.
export function pickUsualRoute(
  routes: Array<{ routeCode: string; vehicleName: string | null; shift: "MORNING" | "EVENING"; billsHere: boolean }>,
): UsualRoute | null {
  const route = routes.find((entry) => entry.billsHere) ?? routes[0];
  if (!route) return null;
  return { label: route.vehicleName ? `${route.routeCode} · ${route.vehicleName}` : route.routeCode, shift: route.shift };
}

function formatQuantity(quantity: number): string {
  return String(Math.round(quantity * 1000) / 1000);
}

// "1 kg Curd, 2 ltr Buffalo Milk": what an extra line delivered, for the note on
// the customer's home-route stop card. Zero quantities are left out.
export function describeItems(items: Array<{ name: string; quantity: number; unit: string }>): string {
  return items
    .filter((item) => item.quantity > 0)
    .map((item) => `${formatQuantity(item.quantity)} ${item.unit} ${item.name}`)
    .join(", ");
}

// A search typed by a driver or the office: at least 2 characters, trimmed, and
// capped so a pasted paragraph is not sent to the database.
export function normaliseExtraSearch(query: string): string | null {
  const trimmed = query.trim().replace(/\s+/g, " ").slice(0, 40);
  return trimmed.length >= 2 ? trimmed : null;
}

// How well a customer matches the driver's search, lower is better. Names
// start with the house number ("811 SHIV COLONY"), so the house number
// comes first, then the mobile number, then the area:
//   0 house number is exactly what was typed   ("811" → "811 SHIV …")
//   1 name starts with it                       ("81"  → "811 SHIV …")
//   2 a later word in the name starts with it   ("shi" → "811 SHIV …")
//   3 anywhere else in the name                 ("811" → "1811 …")
//   4 customer code
//   5 mobile number
//   6 area
export function extraMatchRank(
  customer: { name: string; code: string; mobile: string | null; area: string | null },
  query: string,
): number {
  const q = query.trim().toLowerCase();
  const name = customer.name.trim().toLowerCase();
  const words = name.split(/[\s,/-]+/).filter(Boolean);
  if (words[0] === q) return 0;
  if (name.startsWith(q)) return 1;
  if (words.slice(1).some((word) => word.startsWith(q))) return 2;
  if (name.includes(q)) return 3;
  if (customer.code.toLowerCase().includes(q)) return 4;
  if (customer.mobile?.includes(q)) return 5;
  if (customer.area?.toLowerCase().includes(q)) return 6;
  return 7;
}

// Search results best match first; equal matches in name order, numbers
// compared as numbers so "99 …" comes before "811 …".
export function rankExtraMatches<T extends { name: string; code: string; mobile: string | null; area: string | null }>(
  customers: T[],
  query: string,
): T[] {
  return customers
    .map((customer) => ({ customer, rank: extraMatchRank(customer, query) }))
    .sort((a, b) => a.rank - b.rank || a.customer.name.localeCompare(b.customer.name, "en", { numeric: true, sensitivity: "base" }))
    .map((entry) => entry.customer);
}
