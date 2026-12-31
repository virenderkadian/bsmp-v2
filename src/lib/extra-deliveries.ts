import { prisma } from "@/lib/prisma";
import { describeItems, extraProductRows, normaliseExtraSearch, pickUsualRoute, rankExtraMatches, type ExtraProductInput, type UsualRoute } from "@/lib/extra-delivery-rules";

// Extra deliveries, database side: a line for a customer who is NOT on the
// route's monthly sequence, saved on the route whose vehicle actually carried
// the milk (see DailyRouteEntryLine.isExtra in schema.prisma).
//
// Every query scopes by cityId explicitly. Callers check route ownership (the
// driver's own vehicle, or the office user's city) before calling.
//
// Extras do not feed the customer's "usual order" cache: they are one-offs by
// definition, and folding them in would change what the customer's own route
// pre-fills tomorrow.

function monthStart(date: string): Date {
  return new Date(`${date.slice(0, 7)}-01T00:00:00.000Z`);
}

function day(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

export function isDateInput(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

// Where each customer is normally delivered in the date's month (their billing
// route when they are on more than one; see pickUsualRoute).
export async function usualRoutesFor(cityId: string, date: string, customerIds: string[]): Promise<Map<string, UsualRoute | null>> {
  const result = new Map<string, UsualRoute | null>(customerIds.map((id) => [id, null]));
  if (customerIds.length === 0) return result;
  const rows = await prisma.monthlyRouteCustomerSequence.findMany({
    where: { customerId: { in: customerIds }, sequenceMonth: monthStart(date), status: "ACTIVE", route: { cityId } },
    select: { customerId: true, billsHere: true, route: { select: { code: true, shift: true, vehicle: { select: { name: true } } } } },
    orderBy: [{ route: { shift: "asc" } }, { route: { code: "asc" } }],
  });
  const byCustomer = new Map<string, Parameters<typeof pickUsualRoute>[0]>();
  for (const row of rows) {
    const list = byCustomer.get(row.customerId) ?? [];
    list.push({ routeCode: row.route.code, vehicleName: row.route.vehicle?.name ?? null, shift: row.route.shift, billsHere: row.billsHere });
    byCustomer.set(row.customerId, list);
  }
  for (const [customerId, routes] of byCustomer) result.set(customerId, pickUsualRoute(routes));
  return result;
}

export type ExtraSearchResult = {
  customerId: string;
  customerCode: string;
  name: string;
  area: string | null;
  mobile: string | null;
  usualRoute: string | null;
  usualShift: "MORNING" | "EVENING" | null;
  // Already on this route's sequence: use their normal stop instead.
  onThisRoute: boolean;
  // Already has an extra line on this route for the date: open that one.
  hasExtraToday: boolean;
};

// Active customers in the city matching a name, code or area, at most `limit`.
export async function searchExtraCustomers(input: {
  cityId: string;
  routeId: string;
  date: string;
  query: string;
  limit?: number;
}): Promise<ExtraSearchResult[]> {
  const query = normaliseExtraSearch(input.query);
  if (!query || !isDateInput(input.date)) return [];

  // A wide candidate set, then ranked: alphabetical order alone would let a
  // phone-number match crowd out the customer whose house number was typed.
  const candidates = await prisma.customer.findMany({
    where: {
      cityId: input.cityId,
      isActive: true,
      OR: [
        { name: { contains: query, mode: "insensitive" } },
        { code: { contains: query, mode: "insensitive" } },
        { area: { contains: query, mode: "insensitive" } },
        { mobile: { contains: query } },
      ],
    },
    orderBy: [{ name: "asc" }],
    take: 200,
    select: { id: true, code: true, name: true, area: true, mobile: true },
  });
  const customers = rankExtraMatches(candidates, query).slice(0, Math.min(input.limit ?? 20, 30));
  if (customers.length === 0) return [];
  const ids = customers.map((customer) => customer.id);

  const [usual, onRoute, extrasToday] = await Promise.all([
    usualRoutesFor(input.cityId, input.date, ids),
    prisma.monthlyRouteCustomerSequence.findMany({
      where: { routeId: input.routeId, sequenceMonth: monthStart(input.date), status: "ACTIVE", customerId: { in: ids } },
      select: { customerId: true },
    }),
    prisma.dailyRouteEntryLine.findMany({
      where: { isExtra: true, customerId: { in: ids }, entry: { routeId: input.routeId, entryDate: day(input.date) } },
      select: { customerId: true },
    }),
  ]);
  const onRouteIds = new Set(onRoute.map((row) => row.customerId));
  const extraIds = new Set(extrasToday.map((row) => row.customerId));

  return customers.map((customer) => ({
    customerId: customer.id,
    customerCode: customer.code,
    name: customer.name,
    area: customer.area,
    mobile: customer.mobile,
    usualRoute: usual.get(customer.id)?.label ?? null,
    usualShift: usual.get(customer.id)?.shift ?? null,
    onThisRoute: onRouteIds.has(customer.id),
    hasExtraToday: extraIds.has(customer.id),
  }));
}

export type RouteExtraLine = {
  customerId: string;
  customerCode: string;
  customerName: string;
  customerArea: string | null;
  mobile: string | null;
  latitude: string | null;
  longitude: string | null;
  remarks: string | null;
  usualRoute: string | null;
  usualShift: "MORNING" | "EVENING" | null;
  products: Array<{ productId: string; quantity: number; rateSnapshot: number }>;
};

// The extra lines saved on one route for one date, oldest first.
export async function getRouteExtraLines(input: { cityId: string; routeId: string; date: string }): Promise<RouteExtraLine[]> {
  const lines = await prisma.dailyRouteEntryLine.findMany({
    where: { isExtra: true, entry: { routeId: input.routeId, entryDate: day(input.date), route: { cityId: input.cityId } } },
    orderBy: { createdAt: "asc" },
    select: {
      customerId: true,
      remarks: true,
      customer: { select: { code: true, name: true, area: true, mobile: true, latitude: true, longitude: true } },
      productEntries: { select: { productId: true, quantity: true, rateSnapshot: true } },
    },
  });
  const usual = await usualRoutesFor(input.cityId, input.date, lines.map((line) => line.customerId));
  return lines.map((line) => ({
    customerId: line.customerId,
    customerCode: line.customer.code,
    customerName: line.customer.name,
    customerArea: line.customer.area,
    mobile: line.customer.mobile,
    latitude: line.customer.latitude !== null ? String(line.customer.latitude) : null,
    longitude: line.customer.longitude !== null ? String(line.customer.longitude) : null,
    remarks: line.remarks,
    usualRoute: usual.get(line.customerId)?.label ?? null,
    usualShift: usual.get(line.customerId)?.shift ?? null,
    products: line.productEntries.map((entry) => ({
      productId: entry.productId,
      quantity: Number(entry.quantity),
      rateSnapshot: Number(entry.rateSnapshot),
    })),
  }));
}

export type ElsewhereNote = { routeCode: string; vehicleName: string | null; items: string };

// For the customers on this route: extra deliveries another route's vehicle
// already made to them on the same date. Shown on their stop card so the driver
// does not deliver again what someone else already gave.
export async function getExtrasElsewhere(input: {
  cityId: string;
  routeId: string;
  date: string;
  customerIds: string[];
}): Promise<Map<string, ElsewhereNote[]>> {
  const result = new Map<string, ElsewhereNote[]>();
  if (input.customerIds.length === 0) return result;
  const lines = await prisma.dailyRouteEntryLine.findMany({
    where: {
      isExtra: true,
      customerId: { in: input.customerIds },
      entry: { entryDate: day(input.date), routeId: { not: input.routeId }, route: { cityId: input.cityId } },
    },
    select: {
      customerId: true,
      entry: { select: { vehicle: { select: { name: true } }, route: { select: { code: true, vehicle: { select: { name: true } } } } } },
      productEntries: { select: { quantity: true, product: { select: { name: true, unit: true } } } },
    },
  });
  for (const line of lines) {
    const items = describeItems(
      line.productEntries.map((entry) => ({ name: entry.product.name, quantity: Number(entry.quantity), unit: entry.product.unit })),
    );
    if (!items) continue;
    const list = result.get(line.customerId) ?? [];
    list.push({
      routeCode: line.entry.route.code,
      vehicleName: line.entry.vehicle?.name ?? line.entry.route.vehicle?.name ?? null,
      items,
    });
    result.set(line.customerId, list);
  }
  return result;
}

export type ExtraWriteResult = { ok: true } | { ok: false; error: string };

// Checks every extra write shares: the customer is active in this city, is not
// on this route's sequence (then it is a normal stop, not an extra), and has no
// issued bill for the month that this would change.
async function checkExtraWrite(input: { cityId: string; routeId: string; date: string; customerId: string }): Promise<string | null> {
  const [customer, sequence, frozenBill] = await Promise.all([
    prisma.customer.findFirst({ where: { id: input.customerId, cityId: input.cityId }, select: { isActive: true } }),
    prisma.monthlyRouteCustomerSequence.findFirst({
      where: { routeId: input.routeId, customerId: input.customerId, sequenceMonth: monthStart(input.date), status: "ACTIVE" },
      select: { id: true },
    }),
    // By customer, not route: the customer's one bill may sit on another route.
    prisma.monthlyBill.findFirst({
      where: { customerId: input.customerId, billingMonth: monthStart(input.date), status: { in: ["GENERATED", "LOCKED"] }, route: { cityId: input.cityId } },
      select: { status: true, route: { select: { code: true } } },
    }),
  ]);
  if (!customer) return "Customer not found in this city.";
  if (!customer.isActive) return "This customer is inactive.";
  if (sequence) return "This customer is already on this route. Use their normal stop.";
  if (frozenBill) {
    return `This customer's bill for the month is already ${frozenBill.status === "LOCKED" ? "locked" : "generated"} on ${frozenBill.route.code}. Ask the office to reopen it first.`;
  }
  return null;
}

// Adds or edits one extra line. Quantities replace what was there; a quantity
// taken down to 0 keeps an explicit 0 row (see extraProductRows).
export async function saveExtraLine(input: {
  cityId: string;
  routeId: string;
  date: string;
  customerId: string;
  products: ExtraProductInput[];
  remarks?: string | null;
  // Snapshotted onto the day's entry if this save creates it.
  createVehicleId: string | null;
  createSyncStatus: "SYNCED" | "DRAFT";
}): Promise<ExtraWriteResult> {
  if (!isDateInput(input.date)) return { ok: false, error: "A valid date is required." };

  const problem = await checkExtraWrite(input);
  if (problem) return { ok: false, error: problem };

  const productIds = [...new Set(input.products.map((product) => product.productId))];
  if (productIds.length > 0) {
    const valid = await prisma.product.findMany({ where: { cityId: input.cityId, id: { in: productIds } }, select: { id: true } });
    if (valid.length !== productIds.length) {
      return { ok: false, error: "Some products aren't available in this city. Update the app and try again." };
    }
  }

  await prisma.$transaction(async (tx) => {
    const entry = await tx.dailyRouteEntry.upsert({
      where: { routeId_entryDate: { routeId: input.routeId, entryDate: day(input.date) } },
      update: {},
      create: { routeId: input.routeId, vehicleId: input.createVehicleId, entryDate: day(input.date), syncStatus: input.createSyncStatus },
      select: { id: true },
    });
    const remarks = input.remarks?.trim() || null;
    const line = await tx.dailyRouteEntryLine.upsert({
      where: { entryId_customerId: { entryId: entry.id, customerId: input.customerId } },
      update: { isExtra: true, sequenceNo: 0, skipped: false, remarks },
      create: { entryId: entry.id, customerId: input.customerId, isExtra: true, sequenceNo: 0, skipped: false, remarks },
      select: { id: true },
    });
    const previous = await tx.dailyRouteEntryLineProduct.findMany({ where: { lineId: line.id }, select: { productId: true, quantity: true } });
    const rows = extraProductRows(input.products, new Map(previous.map((row) => [row.productId, Number(row.quantity)])));
    await tx.dailyRouteEntryLineProduct.deleteMany({ where: { lineId: line.id } });
    if (rows.length > 0) {
      await tx.dailyRouteEntryLineProduct.createMany({ data: rows.map((row) => ({ lineId: line.id, ...row })) });
    }
  });

  return { ok: true };
}

// Office only: deletes one extra line entirely. Drivers cannot; they set it to 0.
export async function removeExtraLine(input: { cityId: string; routeId: string; date: string; customerId: string }): Promise<ExtraWriteResult> {
  if (!isDateInput(input.date)) return { ok: false, error: "A valid date is required." };
  const frozenBill = await prisma.monthlyBill.findFirst({
    where: { customerId: input.customerId, billingMonth: monthStart(input.date), status: { in: ["GENERATED", "LOCKED"] }, route: { cityId: input.cityId } },
    select: { status: true, route: { select: { code: true } } },
  });
  if (frozenBill) {
    return { ok: false, error: `This customer's bill for the month is already ${frozenBill.status === "LOCKED" ? "locked" : "generated"} on ${frozenBill.route.code}. Reopen it first.` };
  }

  const line = await prisma.dailyRouteEntryLine.findFirst({
    where: { isExtra: true, customerId: input.customerId, entry: { routeId: input.routeId, entryDate: day(input.date), route: { cityId: input.cityId } } },
    select: { id: true },
  });
  if (!line) return { ok: false, error: "That extra delivery no longer exists." };

  await prisma.$transaction([
    prisma.dailyRouteEntryLineProduct.deleteMany({ where: { lineId: line.id } }),
    prisma.dailyRouteEntryLine.delete({ where: { id: line.id } }),
  ]);
  return { ok: true };
}
