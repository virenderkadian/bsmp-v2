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

// "S09M · MANDEEP", or "S09M · MANDEEP, S09E · MANDEEP" for a morning and evening
// customer: where the customer is normally delivered this month. Null when they
// are on no route's sequence at all.
export function usualRouteLabel(routes: Array<{ routeCode: string; vehicleName: string | null }>): string | null {
  if (routes.length === 0) return null;
  return routes.map((route) => (route.vehicleName ? `${route.routeCode} · ${route.vehicleName}` : route.routeCode)).join(", ");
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
