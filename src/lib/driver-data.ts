import { getLedgerForCustomers } from "@/lib/bill-ledger";
import { customersOwingIncludingOffRoute, outstandingOnBill } from "@/lib/customer-dues";
import { findOffRouteCandidates, loadDues } from "@/lib/dues-data";
import { prisma } from "@/lib/prisma";
import { updateRecentOrderCache } from "@/lib/daily-entry-guard";
import { classifyRecentOrder, type RecentEntry, type RecentOrderSuggestion } from "@/lib/driver-suggestion";
import { getExtrasElsewhere, getRouteExtraLines, isDateInput, saveExtraLine, searchExtraCustomers, usualRoutesFor } from "@/lib/extra-deliveries";
import type { UsualRoute } from "@/lib/extra-delivery-rules";
import type {
  DriverBillDetailResponse,
  DriverDuesCustomer,
  DriverDuesResponse,
  DriverDuesRoute,
  DriverRoute,
  DriverSheetCustomer,
  DriverSheetProduct,
  DriverSheetResponse,
} from "@/lib/driver-api-types";

// Data layer for the driver mobile API.
//
// Every query here scopes by cityId EXPLICITLY, from the driver token, rather
// than leaning on the Prisma city-isolation backstop in src/lib/prisma.ts.
// That backstop is a safety net, and it was silently not applying on this
// path in production: the product catalog came back with every city's
// products merged (a driver in one city saw the other city's items in their
// delivery sheet). Explicit scoping is what the rest of the app already does
// — see the note in prisma.ts that it "is a backstop, not the primary
// defense — every action file already scopes its own queries explicitly".
// Routes are additionally pinned to the token's vehicleId so a driver only
// ever sees their own vehicle's work.

function toMonthStart(dateInput: string): Date {
  const month = /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
    ? dateInput.slice(0, 7)
    : new Date().toISOString().slice(0, 7);
  return new Date(`${month}-01T00:00:00.000Z`);
}

// Start of the month BEFORE the sheet's date. Derived from the requested date
// rather than "now", so opening yesterday's sheet still resolves the month that
// was previous *then*.
function toPreviousMonthStart(dateInput: string): Date {
  const monthStart = toMonthStart(dateInput);
  return new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - 1, 1));
}

function toDay(dateInput: string): Date {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dateInput) ? dateInput : new Date().toISOString().slice(0, 10);
  return new Date(`${day}T00:00:00.000Z`);
}

// How far a new GPS fix must be from a customer's already-saved location
// before it's treated as a real move (vs. ordinary fix jitter) worth asking
// the driver about. Re-verified here in saveDriverLine — see there.
const LOCATION_DRIFT_THRESHOLD_METERS = 35;

// Great-circle distance between two lat/lng points, in meters. Duplicated in
// mobile/src/location.ts rather than imported: this project deliberately
// keeps Metro from reaching outside mobile/'s own directory for anything but
// type-only imports (see that file's header comment), and this is a ~10-line
// pure function — not worth the cross-project resolution risk to dedupe.
function haversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const EARTH_RADIUS_METERS = 6371000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// The vehicle's active routes (what the driver can run).
export async function getDriverRoutes(vehicleId: string, cityId: string): Promise<DriverRoute[]> {
  const routes = await prisma.route.findMany({
    where: { cityId, vehicleId, isActive: true },
    orderBy: [{ shift: "asc" }, { code: "asc" }],
    select: { id: true, code: true, name: true, shift: true },
  });
  return routes.map((route) => ({
    id: route.id,
    code: route.code,
    name: route.name,
    shift: route.shift,
  }));
}

// The delivery sheet for one route + date: the month's customer sequence in
// order, each with the same active product catalog the web Daily Entry screen
// uses (see src/lib/daily-entry.ts), pre-filled with what the customer most
// recently took (their "usual order" — there's no separately configured
// default anywhere in this app; RouteCustomerAssignment /
// RouteCustomerProductDefault exist in the schema but nothing writes to them),
// and any marks already saved for this date. Returns null when the route
// isn't this vehicle's (or doesn't exist).
export async function getDriverSheet(
  vehicleId: string,
  cityId: string,
  routeId: string,
  dateInput: string,
  // Only newer app builds ask for the full catalog (they collapse it behind an
  // "Add product" control). Older builds in drivers' hands render every product
  // as a row, so they keep getting the original Daily Entry list.
  options: { includeReconciliationProducts?: boolean } = {},
): Promise<DriverSheetResponse | null> {
  const sequenceMonth = toMonthStart(dateInput);
  const entryDate = toDay(dateInput);

  const previousMonth = toPreviousMonthStart(dateInput);

  // Fetched alone, ahead of the rest: the recent-order lookup below needs
  // this route's customer ids to scope itself, so it can't run in the same
  // Promise.all.
  const route = await prisma.route.findFirst({
    where: { id: routeId, cityId, vehicleId, isActive: true },
    select: {
      id: true,
      code: true,
      name: true,
      shift: true,
      monthlySequences: {
        where: { status: "ACTIVE", sequenceMonth },
        orderBy: { sequenceNo: "asc" },
        select: {
          customerId: true,
          sequenceNo: true,
          customer: { select: { code: true, name: true, area: true, mobile: true, latitude: true, longitude: true } },
        },
      },
      entries: {
        where: { entryDate },
        take: 1,
        select: {
          lines: {
            select: {
              customerId: true,
              skipped: true,
              remarks: true,
              productEntries: { select: { productId: true, quantity: true, rateSnapshot: true } },
            },
          },
        },
      },
    },
  });

  if (!route) {
    return null;
  }

  const routeCustomerIds = route.monthlySequences.map((seq) => seq.customerId);

  // Order matters — must match the array below.
  const [products, profile, previousBills, recentOrders, extraLines, elsewhere] = await Promise.all([
    // cityId is REQUIRED here, not optional hardening: without it this
    // returned every city's catalog merged together, so a driver saw
    // products that don't exist in their city (and could have delivered
    // against one, writing a cross-city row into billing).
    prisma.product.findMany({
      // Daily Entry products PLUS anything in vehicle reconciliation. A product
      // counted in reconciliation but missing here can never be entered by the
      // driver, so reconciliation would see it as given but never delivered and
      // report the whole quantity as a cash sale.
      where: {
        cityId,
        isActive: true,
        ...(options.includeReconciliationProducts
          ? { OR: [{ showInDailyEntry: true }, { includeInReconciliation: true }] }
          : { showInDailyEntry: true }),
      },
      orderBy: [{ displayOrder: "asc" }, { code: "asc" }],
      select: { id: true, code: true, name: true, shortName: true, unit: true, defaultRate: true },
    }),
    // The city's UPI payee for the on-device payment QR. One row per city.
    prisma.businessProfile.findUnique({
      where: { cityId },
      select: { businessName: true, upiId: true },
    }),
    // Last month's ISSUED bills that still owe something. GENERATED only —
    // see previousBill on DriverSheetCustomer for why DRAFT and LOCKED are both
    // excluded. Explicitly city-scoped: MonthlyBill isn't covered by the Prisma
    // city guard.
    prisma.monthlyBill.findMany({
      where: {
        route: { cityId },
        billingMonth: previousMonth,
        status: "GENERATED",
        closingBalance: { gt: 0 },
      },
      select: { id: true, customerId: true, routeId: true, paymentAmount: true, closingBalance: true },
    }),
    // The same most-recent-non-zero-quantity cache the web Daily Entry and
    // Monthly Deliveries screens' own "Fill usual" reads (see
    // src/lib/daily-entry-guard.ts's updateRecentOrderCache, which keeps it
    // current). This used to be reconstructed here from scratch — a 45-day
    // scan of every line and product row on the route, the single heaviest
    // query the driver app ran, re-run on every sheet sync. Reading the
    // already-maintained cache instead is both far cheaper (one row per
    // customer+product actually seen, not one row per line per day) and more
    // consistent with what "usual order" means everywhere else in the app —
    // per-product independently, not frozen to whichever single day the old
    // scan happened to land on first.
    prisma.customerProductRecentOrder.findMany({
      where: { customerId: { in: routeCustomerIds } },
      select: { customerId: true, productId: true, entries: true },
    }),
    // Extra deliveries on this route for the date (customers not on its
    // sequence), and extras OTHER vehicles made today to this route's own
    // customers, for the "also got today" note.
    isDateInput(dateInput) ? getRouteExtraLines({ cityId, routeId, date: dateInput }) : Promise.resolve([]),
    isDateInput(dateInput)
      ? getExtrasElsewhere({ cityId, routeId, date: dateInput, customerIds: routeCustomerIds })
      : Promise.resolve(new Map<string, Array<{ routeCode: string; vehicleName: string | null; items: string }>>()),
  ]);

  const lineByCustomer = new Map((route.entries[0]?.lines ?? []).map((line) => [line.customerId, line]));
  // What is still owed on each of those bills: the same rule as the dues screen, so a payment the
  // office recorded after the bill was generated is taken off rather than shown as still due.
  const dueLedger = await getLedgerForCustomers(prisma, cityId, previousBills.map((bill) => bill.customerId));
  const previousBillByCustomer = new Map<string, { id: string; outstanding: number }>();
  for (const bill of previousBills) {
    const outstanding = outstandingOnBill(
      {
        billId: bill.id,
        customerId: bill.customerId,
        routeId: bill.routeId,
        month: previousMonth.toISOString().slice(0, 7),
        status: "GENERATED",
        paymentAmount: Number(bill.paymentAmount),
        closingBalance: Number(bill.closingBalance),
      },
      dueLedger.get(bill.customerId),
    );
    if (outstanding > 0) previousBillByCustomer.set(bill.customerId, { id: bill.id, outstanding });
  }
  const previousMonthLabel = previousMonth.toISOString().slice(0, 7);

  // Per customer+product: is this part of their usual order (pre-fill it) or
  // only an occasional purchase (offer it, don't pre-fill)? See
  // driver-suggestion.ts for the rule and why.
  const suggestionByCustomer = new Map<string, Map<string, RecentOrderSuggestion>>();
  recentOrders.forEach((order) => {
    const entries = order.entries as unknown as RecentEntry[];
    const suggestion = classifyRecentOrder(entries, dateInput);
    if (suggestion.usualQty !== undefined || suggestion.occasional) {
      const byProduct = suggestionByCustomer.get(order.customerId) ?? new Map<string, RecentOrderSuggestion>();
      byProduct.set(order.productId, suggestion);
      suggestionByCustomer.set(order.customerId, byProduct);
    }
  });

  const customers: DriverSheetCustomer[] = route.monthlySequences.map((seq) => {
    const savedLine = lineByCustomer.get(seq.customerId);
    const savedProducts = new Map((savedLine?.productEntries ?? []).map((entry) => [entry.productId, entry]));
    const suggestions = suggestionByCustomer.get(seq.customerId);

    const sheetProducts: DriverSheetProduct[] = products.map((product) => {
      const saved = savedProducts.get(product.id);
      const suggestion = suggestions?.get(product.id);
      const defaultQty = suggestion?.usualQty !== undefined ? String(suggestion.usualQty) : "0";
      // Once there's a real line for today, it's authoritative — 0 if this
      // product isn't on it, never the recent-order suggestion. Without this,
      // a skipped (or partially-delivered) line would misreport the
      // suggested "usual order" as if it had actually been delivered.
      const deliveredQty = savedLine ? String(saved?.quantity ?? 0) : defaultQty;
      return {
        productId: product.id,
        code: product.code,
        name: product.name,
        shortName: product.shortName,
        unit: product.unit,
        rate: String(saved?.rateSnapshot ?? product.defaultRate),
        defaultQty,
        deliveredQty,
        occasional: suggestion?.occasional
          ? { quantity: String(suggestion.occasional.quantity), date: suggestion.occasional.date, daysAgo: suggestion.occasional.daysAgo }
          : null,
      };
    });

    const notes = elsewhere.get(seq.customerId);
    return {
      ...(notes && notes.length > 0 ? { elsewhereToday: notes } : {}),
      customerId: seq.customerId,
      customerCode: seq.customer.code,
      sequenceNo: seq.sequenceNo,
      name: seq.customer.name,
      area: seq.customer.area,
      mobile: seq.customer.mobile,
      products: sheetProducts,
      skipped: savedLine?.skipped ?? false,
      remarks: savedLine?.remarks ?? null,
      saved: Boolean(savedLine),
      latitude: seq.customer.latitude !== null ? String(seq.customer.latitude) : null,
      longitude: seq.customer.longitude !== null ? String(seq.customer.longitude) : null,
      previousBill: (() => {
        const bill = previousBillByCustomer.get(seq.customerId);
        return bill
          ? { billId: bill.id, month: previousMonthLabel, outstanding: String(bill.outstanding) }
          : null;
      })(),
    };
  });

  // Extras: always saved, never pre-filled, product rows exactly as recorded.
  const extras: DriverSheetCustomer[] = extraLines.map((line) =>
    extraSheetCustomer(products, line, line.usualRoute && line.usualShift ? { label: line.usualRoute, shift: line.usualShift } : null),
  );

  return {
    route: { id: route.id, code: route.code, name: route.name, shift: route.shift },
    date: dateInput,
    customers,
    extras,
    upi: profile?.upiId ? { upiId: profile.upiId, payeeName: profile.businessName } : null,
  };
}

type CatalogProduct = { id: string; code: string; name: string; shortName: string | null; unit: string; defaultRate: unknown };

// An extra delivery as a stop card. `line` is the saved extra, or null for a
// customer the driver has just picked and not saved yet.
function extraSheetCustomer(
  catalog: CatalogProduct[],
  line: {
    customerId: string;
    customerCode: string;
    customerName: string;
    customerArea: string | null;
    mobile: string | null;
    latitude: string | null;
    longitude: string | null;
    remarks: string | null;
    products: Array<{ productId: string; quantity: number; rateSnapshot: number }>;
  },
  usualRoute: UsualRoute | null,
  saved = true,
): DriverSheetCustomer {
  const savedProducts = new Map(line.products.map((product) => [product.productId, product]));
  return {
    customerId: line.customerId,
    customerCode: line.customerCode,
    sequenceNo: 0,
    name: line.customerName,
    area: line.customerArea,
    mobile: line.mobile,
    products: catalog.map((product) => {
      const entry = savedProducts.get(product.id);
      return {
        productId: product.id,
        code: product.code,
        name: product.name,
        shortName: product.shortName,
        unit: product.unit,
        rate: String(entry?.rateSnapshot ?? product.defaultRate),
        defaultQty: "0",
        deliveredQty: String(entry?.quantity ?? 0),
        occasional: null,
      };
    }),
    skipped: false,
    remarks: line.remarks,
    saved,
    previousBill: null,
    latitude: line.latitude,
    longitude: line.longitude,
    extra: { usualRoute: usualRoute?.label ?? null, usualShift: usualRoute?.shift ?? null },
  };
}

// Customers in the driver's city matching a name, code or area, to add as an
// extra delivery on this route. Null when the route isn't this vehicle's.
export async function searchDriverExtraCustomers(vehicleId: string, cityId: string, routeId: string, dateInput: string, query: string) {
  const route = await prisma.route.findFirst({ where: { id: routeId, cityId, vehicleId, isActive: true }, select: { id: true } });
  if (!route) return null;
  return searchExtraCustomers({ cityId, routeId, date: dateInput, query });
}

// The stop card for a customer the driver picked as an extra: the saved extra
// if there is one today, otherwise a blank card (every quantity 0).
export async function getDriverExtraCard(
  vehicleId: string,
  cityId: string,
  routeId: string,
  dateInput: string,
  customerId: string,
): Promise<{ ok: true; customer: DriverSheetCustomer } | { ok: false; status: number; error: string }> {
  if (!isDateInput(dateInput)) return { ok: false, status: 400, error: "A valid date is required." };
  const route = await prisma.route.findFirst({ where: { id: routeId, cityId, vehicleId, isActive: true }, select: { id: true } });
  if (!route) return { ok: false, status: 404, error: "Route not found for this vehicle." };

  const [customer, onRoute, catalog, existing, usual] = await Promise.all([
    prisma.customer.findFirst({
      where: { id: customerId, cityId, isActive: true },
      select: { id: true, code: true, name: true, area: true, mobile: true, latitude: true, longitude: true },
    }),
    prisma.monthlyRouteCustomerSequence.findFirst({
      where: { routeId, customerId, sequenceMonth: toMonthStart(dateInput), status: "ACTIVE" },
      select: { id: true },
    }),
    prisma.product.findMany({
      where: { cityId, isActive: true, OR: [{ showInDailyEntry: true }, { includeInReconciliation: true }] },
      orderBy: [{ displayOrder: "asc" }, { code: "asc" }],
      select: { id: true, code: true, name: true, shortName: true, unit: true, defaultRate: true },
    }),
    getRouteExtraLines({ cityId, routeId, date: dateInput }).then((lines) => lines.find((line) => line.customerId === customerId) ?? null),
    usualRoutesFor(cityId, dateInput, [customerId]),
  ]);
  if (!customer) return { ok: false, status: 404, error: "Customer not found." };
  if (onRoute) return { ok: false, status: 409, error: "This customer is already on this route. Use their normal stop." };

  const line = existing ?? {
    customerId: customer.id,
    customerCode: customer.code,
    customerName: customer.name,
    customerArea: customer.area,
    mobile: customer.mobile,
    latitude: customer.latitude !== null ? String(customer.latitude) : null,
    longitude: customer.longitude !== null ? String(customer.longitude) : null,
    remarks: null,
    products: [],
  };
  return { ok: true, customer: extraSheetCustomer(catalog, line, usual.get(customerId) ?? null, Boolean(existing)) };
}

export type SaveDriverLineInput = {
  skipped: boolean;
  remarks?: string;
  products: Array<{ productId: string; quantity: number; rateSnapshot: number }>;
  location?: { latitude: number; longitude: number };
  // True only when the driver explicitly answered "yes" to the "update saved
  // location?" prompt shown after a >12m drift was detected client-side.
  // Re-verified server-side rather than trusted outright, since it overwrites
  // persisted customer data.
  confirmLocationUpdate?: boolean;
  // An extra delivery: the customer is not on this route's sequence.
  extra?: boolean;
};

export type SaveDriverLineResult =
  | { ok: true; customer: DriverSheetCustomer }
  | { ok: false; error: string };

// Per-customer incremental save — writes just this one customer's line for the
// date (upsert the day's entry, upsert the line, replace its product rows),
// leaving every other customer on the route untouched. Refuses if this
// customer's bill for the month is already finalized (Generated/Locked).
export async function saveDriverLine(
  vehicleId: string,
  cityId: string,
  routeId: string,
  customerId: string,
  dateInput: string,
  input: SaveDriverLineInput,
): Promise<SaveDriverLineResult> {
  const sequenceMonth = toMonthStart(dateInput);
  const entryDate = toDay(dateInput);

  const route = await prisma.route.findFirst({
    where: { id: routeId, cityId, vehicleId, isActive: true },
    select: { id: true },
  });
  if (!route) {
    return { ok: false, error: "Route not found for this vehicle." };
  }

  const sequence = await prisma.monthlyRouteCustomerSequence.findUnique({
    where: { routeId_sequenceMonth_customerId: { routeId, sequenceMonth, customerId } },
    select: { sequenceNo: true },
  });
  if (!sequence) {
    if (!input.extra) {
      return { ok: false, error: "Customer isn't on this route's sequence for the month." };
    }
    // An extra delivery: saved on this route because this vehicle carried it.
    if (input.skipped) {
      return { ok: false, error: "An extra delivery can't be skipped. Set it to 0 instead." };
    }
    const saved = await saveExtraLine({
      cityId,
      routeId,
      date: dateInput,
      customerId,
      products: input.products,
      remarks: input.remarks,
      createVehicleId: vehicleId,
      createSyncStatus: "SYNCED",
    });
    if (!saved.ok) return { ok: false, error: saved.error };
    const card = await getDriverExtraCard(vehicleId, cityId, routeId, dateInput, customerId);
    return card.ok ? { ok: true, customer: card.customer } : { ok: false, error: "Saved, but could not reload the customer." };
  }

  // Scoped by CUSTOMER, not by route. A customer running two routes gets one
  // combined bill issued against whichever route is flagged billsHere, so
  // matching on routeId here would miss a frozen bill sitting on their OTHER
  // route — and let a delivery quietly change the data behind a bill that's
  // already been issued, which is the exact thing this guard exists to stop.
  const frozenBill = await prisma.monthlyBill.findFirst({
    where: {
      customerId,
      billingMonth: sequenceMonth,
      status: { in: ["GENERATED", "LOCKED"] },
      route: { cityId },
    },
    select: { status: true, route: { select: { code: true } } },
  });
  if (frozenBill) {
    return {
      ok: false,
      error: `This customer's bill for the month is already ${
        frozenBill.status === "LOCKED" ? "locked" : "generated"
      } on ${frozenBill.route.code} — ask the office to reopen it before changing today's delivery.`,
    };
  }

  const productRows = input.skipped
    ? []
    : input.products
        .filter((product) => product.quantity > 0)
        .map((product) => ({ productId: product.productId, quantity: product.quantity, rateSnapshot: product.rateSnapshot }));

  // Never trust the client's productIds: a phone still running the build that
  // listed every city's catalog (or an offline save queued from before this
  // fix) could post a product belonging to another city, which would land a
  // cross-city row in billing. Verified against this city's catalog here so a
  // stale client gets a clear rejection instead of silently corrupting data.
  if (productRows.length > 0) {
    const validProducts = await prisma.product.findMany({
      where: { cityId, id: { in: productRows.map((row) => row.productId) } },
      select: { id: true },
    });
    const validIds = new Set(validProducts.map((product) => product.id));
    const unknown = productRows.filter((row) => !validIds.has(row.productId));
    if (unknown.length > 0) {
      return {
        ok: false,
        error: "Some products aren't available in this city — please update the app and try again.",
      };
    }
  }

  await prisma.$transaction(async (tx) => {
    const entry = await tx.dailyRouteEntry.upsert({
      where: { routeId_entryDate: { routeId, entryDate } },
      update: {},
      // vehicleId is the authenticated vehicle whose driver is saving this,
      // already checked against the route above — so it is the vehicle that
      // genuinely ran the round, not a lookup that could drift later. Set on
      // create only; see the column comment in schema.prisma.
      create: { routeId, vehicleId, entryDate, syncStatus: "SYNCED" },
      select: { id: true },
    });

    const line = await tx.dailyRouteEntryLine.upsert({
      where: { entryId_customerId: { entryId: entry.id, customerId } },
      // isExtra cleared: the customer is on the sequence now, so this is a
      // normal stop even if an extra was saved for them earlier in the day.
      update: { sequenceNo: sequence.sequenceNo, skipped: input.skipped, remarks: input.remarks?.trim() || null, isExtra: false },
      create: {
        entryId: entry.id,
        customerId,
        isExtra: false,
        sequenceNo: sequence.sequenceNo,
        skipped: input.skipped,
        remarks: input.remarks?.trim() || null,
      },
      select: { id: true },
    });

    // Captured before the delete below, so a resave (the driver correcting a
    // line already saved today) only feeds the "usual order" cache (see
    // updateRecentOrderCache) the pairs whose quantity actually changed,
    // same as the web Daily Entry save path does.
    const previousProducts = await tx.dailyRouteEntryLineProduct.findMany({
      where: { lineId: line.id },
      select: { productId: true, quantity: true },
    });
    const previousQtyByProduct = new Map(
      previousProducts.map((row) => [row.productId, Number(row.quantity)]),
    );

    await tx.dailyRouteEntryLineProduct.deleteMany({ where: { lineId: line.id } });
    if (productRows.length > 0) {
      await tx.dailyRouteEntryLineProduct.createMany({
        data: productRows.map((row) => ({ lineId: line.id, ...row })),
      });
    }

    // Keep CustomerProductRecentOrder in step with a driver's own save too —
    // without this, a route worked entirely from the mobile app would never
    // update "usual order"/"unusual quantity" on the web Daily Entry grid,
    // even though that cache is exactly what the mobile sheet's own "usual"
    // default (see getDriverSheet below) reads from.
    const newQtyByProduct = new Map(productRows.map((row) => [row.productId, row.quantity]));
    const touchedProductIds = new Set([...previousQtyByProduct.keys(), ...newQtyByProduct.keys()]);
    const changes = [...touchedProductIds]
      .map((productId) => ({
        productId,
        newQty: newQtyByProduct.get(productId) ?? 0,
        previousQty: previousQtyByProduct.get(productId) ?? 0,
      }))
      .filter((change) => change.newQty !== change.previousQty)
      .map((change) => ({
        customerId,
        productId: change.productId,
        date: entryDate.toISOString().slice(0, 10),
        newQty: change.newQty,
      }));
    await updateRecentOrderCache(tx, changes);

    // Backfill the customer's location from their first delivery that
    // includes one. After that, a new fix only overwrites it if the driver
    // was prompted (client-side, comparing against the location it already
    // had) and said yes — never silently, since a single GPS fix is a
    // point-in-time reading, not necessarily more accurate than what's saved.
    // Skipped visits never carry a location; see DriverSaveLineRequest.location.
    if (!input.skipped && input.location) {
      const existing = await tx.customer.findUnique({
        where: { id: customerId },
        select: { latitude: true, longitude: true },
      });
      if (existing && existing.latitude === null && existing.longitude === null) {
        await tx.customer.update({
          where: { id: customerId },
          data: { latitude: input.location.latitude, longitude: input.location.longitude },
        });
      } else if (existing && input.confirmLocationUpdate) {
        // Re-check the drift ourselves rather than trusting the client's flag
        // at face value — it only means "the driver said yes to a prompt",
        // not "the distance genuinely warrants it".
        const distance = haversineDistanceMeters(
          Number(existing.latitude),
          Number(existing.longitude),
          input.location.latitude,
          input.location.longitude,
        );
        if (distance > LOCATION_DRIFT_THRESHOLD_METERS) {
          await tx.customer.update({
            where: { id: customerId },
            data: { latitude: input.location.latitude, longitude: input.location.longitude },
          });
        }
      }
    }
  });

  const sheet = await getDriverSheet(vehicleId, cityId, routeId, dateInput);
  const customer = sheet?.customers.find((entry) => entry.customerId === customerId);
  if (!customer) {
    return { ok: false, error: "Saved, but could not reload the customer." };
  }
  return { ok: true, customer };
}

export type RecordDriverPaymentInput = {
  paymentId: string;
  customerId: string;
  amount: number;
  mode: "CASH" | "UPI";
  paidOn: string;
};

export type RecordDriverPaymentResult =
  | { ok: true; payment: { id: string; amount: string; mode: string; status: string; paidOn: string } }
  | { ok: false; error: string };

// Records money collected at the door.
//
// ALWAYS status PENDING. This is a driver's claim that they were handed money,
// not a confirmed receipt — the office verifies it afterwards. That distinction
// is load-bearing rather than cosmetic: the ledger (bill-ledger.ts) counts only
// VERIFIED payments, so a driver-entered payment must not reduce anyone's
// outstanding balance until someone in the office confirms it.
//
// Idempotent on the client-supplied id, so an offline replay or a double tap
// cannot record the same money twice.
export async function recordDriverPayment(
  vehicleId: string,
  cityId: string,
  routeId: string,
  input: RecordDriverPaymentInput,
): Promise<RecordDriverPaymentResult> {
  const route = await prisma.route.findFirst({
    where: { id: routeId, cityId, vehicleId, isActive: true },
    select: { id: true },
  });
  if (!route) {
    return { ok: false, error: "Route not found for this vehicle." };
  }

  // The customer must belong to this city — a driver can only collect from
  // people they actually serve.
  const customer = await prisma.customer.findFirst({
    where: { id: input.customerId, cityId },
    select: { id: true, code: true },
  });
  if (!customer) {
    return { ok: false, error: "Customer not found." };
  }

  if (!(input.amount > 0)) {
    return { ok: false, error: "Enter an amount greater than zero." };
  }

  const paidOn = toDay(input.paidOn);

  const payment = await prisma.payment.upsert({
    where: { id: input.paymentId },
    // Empty on purpose: a retry must not be able to change an amount or a mode
    // after the fact, only confirm the row already exists.
    update: {},
    create: {
      id: input.paymentId,
      customerId: customer.id,
      routeId,
      amount: input.amount,
      paymentDate: paidOn,
      mode: input.mode,
      status: "PENDING",
      notes: `${customer.code} paid the bill (collected by driver)`,
    },
    select: { id: true, amount: true, mode: true, status: true, paymentDate: true },
  });

  return {
    ok: true,
    payment: {
      id: payment.id,
      amount: String(payment.amount),
      mode: String(payment.mode),
      status: String(payment.status),
      paidOn: payment.paymentDate.toISOString().slice(0, 10),
    },
  };
}

export type UpdateDriverCustomerResult =
  | { ok: true; customer: { customerId: string; mobile: string | null } }
  | { ok: false; error: string };

// Drivers are the ones who discover a wrong or missing phone number, so they
// can correct it at the door. City-scoped like everything else here, and it
// only ever touches `mobile` — no other customer field is reachable from a
// driver-authenticated request.
export async function updateDriverCustomerMobile(
  cityId: string,
  customerId: string,
  mobile: string | null,
): Promise<UpdateDriverCustomerResult> {
  const existing = await prisma.customer.findFirst({
    where: { id: customerId, cityId },
    select: { id: true, mobile: true },
  });
  if (!existing) {
    return { ok: false, error: "Customer not found." };
  }

  const next = mobile?.trim() ? mobile.trim() : null;

  const updated = await prisma.customer.update({
    where: { id: existing.id },
    data: { mobile: next },
    select: { id: true, mobile: true },
  });

  return { ok: true, customer: { customerId: updated.id, mobile: updated.mobile } };
}

// Every GENERATED, still-owing bill across every route this vehicle runs —
// not just last month, unlike DriverSheetCustomer.previousBill, which only
// ever shows last month's and is scoped to whichever route sheet is open
// right now. This is the full picture for a "who still owes money" screen.
// Read-only: nothing here is a write path.
export async function getDriverDues(vehicleId: string, cityId: string): Promise<DriverDuesResponse> {
  const sequenceMonth = toMonthStart(new Date().toISOString().slice(0, 10));

  const profile = await prisma.businessProfile.findUnique({ where: { cityId }, select: { businessName: true, upiId: true } });
  const upi = profile?.upiId ? { upiId: profile.upiId, payeeName: profile.businessName } : null;

  // Who might owe: customers with an unpaid issued bill on one of this
  // vehicle's routes. Whether they really do is decided below from their
  // LATEST bill (see customer-dues.ts) — not from every unpaid month.
  // Plus customers on no route any more whose last bill (on this vehicle) is
  // LOCKED but unpaid: no later bill will ever carry it, so it is collected
  // from that bill (see customer-dues.ts offRouteDue).
  const [candidateRows, offRouteIds] = await Promise.all([
    prisma.monthlyBill.findMany({
      where: { route: { vehicleId, cityId, isActive: true }, status: "GENERATED", closingBalance: { gt: 0 } },
      select: { customerId: true },
      distinct: ["customerId"],
    }),
    findOffRouteCandidates(cityId, { vehicleId, statuses: ["LOCKED"] }),
  ]);
  const customerIds = [...new Set([...candidateRows.map((row) => row.customerId), ...offRouteIds])];
  if (customerIds.length === 0) {
    return { routes: [], grandTotalOutstanding: "0.00", customerCount: 0, upi };
  }

  // Each customer's latest issued bill and their ledger totals, one row each
  // (dues-data.ts) — not every bill they ever had.
  const [{ issued, payments }, customers] = await Promise.all([
    loadDues(cityId, customerIds),
    prisma.customer.findMany({ where: { id: { in: customerIds }, cityId }, select: { id: true, code: true, name: true, mobile: true } }),
  ]);
  const routeRows = await prisma.route.findMany({
    where: { id: { in: [...new Set(issued.map((bill) => bill.routeId))] }, cityId },
    select: { id: true, code: true, name: true, vehicleId: true, isActive: true },
  });
  const routeById = new Map(routeRows.map((route) => [route.id, route]));
  const customerById = new Map(customers.map((customer) => [customer.id, customer]));

  // Only this vehicle's customers: the latest bill must sit on one of its
  // active routes. One entry per customer — under their billing route.
  const owing = [...customersOwingIncludingOffRoute(issued, payments).entries()].filter(([, due]) => {
    const route = routeById.get(due.bill.routeId);
    return route?.vehicleId === vehicleId && route.isActive;
  });
  if (owing.length === 0) {
    return { routes: [], grandTotalOutstanding: "0.00", customerCount: 0, upi };
  }

  // This month's delivery-sequence position, so each route's list reads in the
  // order the driver walks it. A customer can owe without still being on the
  // route (moved off since) — sorted to the end rather than dropped.
  const routeIds = [...new Set(owing.map(([, due]) => due.bill.routeId))];
  const sequences = await prisma.monthlyRouteCustomerSequence.findMany({
    where: { routeId: { in: routeIds }, sequenceMonth, status: "ACTIVE" },
    select: { routeId: true, customerId: true, sequenceNo: true },
  });
  const sequenceByKey = new Map(sequences.map((seq) => [`${seq.routeId}:${seq.customerId}`, seq.sequenceNo]));

  let grandTotal = 0;
  const routes: DriverDuesRoute[] = routeIds
    .map((routeId) => {
      const route = routeById.get(routeId)!;
      const customersHere: DriverDuesCustomer[] = owing
        .filter(([, due]) => due.bill.routeId === routeId)
        .map(([customerId, due]) => {
          const customer = customerById.get(customerId);
          return {
            customerId,
            customerCode: customer?.code ?? "",
            customerName: customer?.name ?? "",
            mobile: customer?.mobile ?? null,
            sequenceNo: sequenceByKey.get(`${routeId}:${customerId}`) ?? null,
            totalOutstanding: due.outstanding.toFixed(2),
            bills: [{ billId: due.bill.billId, month: due.bill.month, outstanding: due.outstanding.toFixed(2) }],
            offRoute: due.offRoute === true,
          };
        })
        .sort((a, b) => {
          if (a.sequenceNo !== null && b.sequenceNo !== null) return a.sequenceNo - b.sequenceNo;
          if (a.sequenceNo !== null) return -1;
          if (b.sequenceNo !== null) return 1;
          return a.customerName.localeCompare(b.customerName, undefined, { numeric: true });
        });
      const routeTotal = customersHere.reduce((sum, customer) => sum + Number(customer.totalOutstanding), 0);
      grandTotal += routeTotal;
      return { routeId, routeCode: route.code, routeName: route.name, customers: customersHere, totalOutstanding: routeTotal.toFixed(2) };
    })
    .sort((a, b) => a.routeCode.localeCompare(b.routeCode));

  return { routes, grandTotalOutstanding: grandTotal.toFixed(2), customerCount: owing.length, upi };
}

export type GetDriverBillDetailResult =
  | { ok: true; bill: DriverBillDetailResponse }
  | { ok: false; error: string };

// Read-only view of one bill's full breakdown, the mobile equivalent of
// opening a bill on the web — same fields, no write path. Authorization is
// "this bill's route belongs to this vehicle, in this driver's city", same
// scoping saveDriverLine and recordDriverPayment already use.
export async function getDriverBillDetail(
  vehicleId: string,
  cityId: string,
  billId: string,
): Promise<GetDriverBillDetailResult> {
  const bill = await prisma.monthlyBill.findFirst({
    where: { id: billId, route: { vehicleId, cityId } },
    select: {
      id: true,
      billingMonth: true,
      status: true,
      openingBalance: true,
      deliveryAmount: true,
      paymentAmount: true,
      closingBalance: true,
      customer: { select: { id: true, code: true, name: true, mobile: true } },
      route: { select: { id: true, code: true, name: true } },
      items: {
        select: {
          totalQty: true,
          averageRate: true,
          totalAmount: true,
          product: { select: { id: true, code: true, name: true, shortName: true, unit: true } },
        },
      },
    },
  });
  if (!bill) {
    return { ok: false, error: "Bill not found." };
  }
  if (bill.status !== "GENERATED" && bill.status !== "LOCKED") {
    // A DRAFT or CANCELLED bill was never issued to the customer — nothing
    // for a driver to be shown against it.
    return { ok: false, error: "This bill hasn't been issued yet." };
  }

  return {
    ok: true,
    bill: {
      billId: bill.id,
      month: bill.billingMonth.toISOString().slice(0, 7),
      status: bill.status,
      customer: {
        customerId: bill.customer.id,
        customerCode: bill.customer.code,
        customerName: bill.customer.name,
        mobile: bill.customer.mobile,
      },
      route: { routeId: bill.route.id, routeCode: bill.route.code, routeName: bill.route.name },
      openingBalance: String(bill.openingBalance),
      deliveryAmount: String(bill.deliveryAmount),
      paymentAmount: String(bill.paymentAmount),
      closingBalance: String(bill.closingBalance),
      items: bill.items.map((item) => ({
        productId: item.product.id,
        code: item.product.code,
        name: item.product.name,
        shortName: item.product.shortName,
        unit: item.product.unit,
        totalQty: String(item.totalQty),
        averageRate: String(item.averageRate),
        totalAmount: String(item.totalAmount),
      })),
    },
  };
}
