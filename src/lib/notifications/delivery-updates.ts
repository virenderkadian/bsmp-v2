import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { Prisma, type RouteShift } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { withDbTimeout } from "@/lib/db-timeout";
import { assertNotificationsEnabled } from "@/lib/notifications/config";
import { normalizeIndianMobile } from "@/lib/notifications/phone";
import { buildDeliveredItemsText, MAX_NOTICE_TEXT, type DeliveredItem } from "@/lib/notifications/zoepact-templates";
import { prisma } from "@/lib/prisma";
import {
  assignDayMessages,
  deliveryDayPrefix,
  deliveryDedupeKey,
  deliveryPickId,
  deliveryState,
  latestDayMessage,
  legacyDeliveryDedupeKey,
  nextDeliveryAgainKey,
  type DayMessage,
  type DeliveryStatusRow,
} from "@/lib/notifications/delivery-status";

// "Your delivery is completed": what a customer received on one route on a day, with the
// price of each line and that delivery's total. A customer delivered on two routes (milk
// in the morning, ghee in the evening) gets a message for each. The office picks the date
// and then the deliveries, so nothing here fires by itself when a driver saves a stop.
//
// The figures are the delivery entries as saved (quantity x the rate recorded on the entry).

export type DeliveryCandidate = {
  pickId: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  recipient: string;
  routeId: string;
  routeLabel: string;
  shift: RouteShift;
  vehicleId: string;
  vehicleLabel: string;
  itemsText: string;
  amount: number;
};

type Place = Pick<DeliveryCandidate, "pickId" | "customerId" | "customerCode" | "customerName" | "routeId" | "routeLabel" | "shift" | "vehicleId" | "vehicleLabel" | "itemsText" | "amount">;

export type DeliveryAudience = {
  candidates: DeliveryCandidate[];
  // Customers delivered that day but left out, counted rather than listed.
  noConsent: number;
  // Has general WhatsApp consent but has not opted in to delivery updates.
  noDeliveryOptIn: number;
  noNumber: number;
  tooLong: number;
  // Customers who had a delivery that day at all (before any of the above).
  delivered: number;
  // The deliveries left out above, with why, so the day's board can still list them.
  excluded: Array<Omit<Place, "itemsText"> & { reason: string }>;
  // Each customer's whole day as one list, as messages sent before the per-route change
  // described it. Used only to match those old messages to the deliveries they covered.
  wholeDayItemsText: Map<string, string>;
};

function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

// "2026-11-21" -> "21 November 2026", the way the customer reads it.
export function readableDay(value: string): string {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

// The date line of the message, with the trip, so two messages on one day read apart:
// "21 November 2026 (शाम / Evening)".
export function deliveryDateText(day: string, shift: RouteShift): string {
  return `${readableDay(day)} (${shift === "MORNING" ? "सुबह / Morning" : "शाम / Evening"})`;
}

type TotalRow = { customerId: string; routeId: string; productId: string; quantity: unknown; amount: unknown };
type Line = DeliveredItem & { productId: string; order: number };

function sortLines(lines: Line[]): Line[] {
  // The products' own display order, then name. The database returns grouped rows in no
  // particular order, so without this a message could list the same products differently.
  return lines.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

const total = (lines: Line[]) => Math.round(lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;

export async function planDeliveryUpdates(cityId: string, day: string): Promise<DeliveryAudience> {
  if (!isDay(day)) throw new Error("Choose a valid date.");
  const date = new Date(`${day}T00:00:00.000Z`);

  // One small aggregate for one day, summed in the database. Lines the driver skipped
  // carry no quantity, so "quantity > 0" leaves out anyone who wasn't delivered.
  const totals = await withDbTimeout(
    prisma.$queryRaw<TotalRow[]>`
      SELECT dl."customerId" AS "customerId", e."routeId" AS "routeId", dp."productId" AS "productId",
        SUM(dp.quantity)::numeric AS quantity, SUM(dp.quantity * dp."rateSnapshot")::numeric AS amount
      FROM "DailyRouteEntryLineProduct" dp
      JOIN "DailyRouteEntryLine" dl ON dl.id = dp."lineId"
      JOIN "DailyRouteEntry" e ON e.id = dl."entryId"
      JOIN "Route" r ON r.id = e."routeId"
      WHERE r."cityId" = ${cityId}::uuid AND e."entryDate" = ${date}::date AND dl.skipped = false AND dp.quantity > 0
      GROUP BY dl."customerId", e."routeId", dp."productId"
    `,
    "Loading the day's deliveries",
    20_000,
  );

  if (totals.length === 0) {
    return { candidates: [], noConsent: 0, noDeliveryOptIn: 0, noNumber: 0, tooLong: 0, delivered: 0, excluded: [], wholeDayItemsText: new Map() };
  }

  const customerIds = [...new Set(totals.map((row) => row.customerId))];
  const productIds = [...new Set(totals.map((row) => row.productId))];
  const routeIds = [...new Set(totals.map((row) => row.routeId))];

  const [customers, products, routeInfo] = await withDbTimeout(
    Promise.all([
      prisma.customer.findMany({
        where: { id: { in: customerIds }, cityId },
        select: { id: true, code: true, name: true, mobile: true, whatsappOptInAt: true, deliveryUpdatesOptInAt: true },
        orderBy: { code: "asc" },
      }),
      prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, shortName: true, unit: true, displayOrder: true } }),
      prisma.route.findMany({
        where: { id: { in: routeIds }, cityId },
        select: { id: true, code: true, name: true, shift: true, vehicle: { select: { id: true, code: true, name: true } } },
      }),
    ]),
    "Loading delivery details",
    20_000,
  );

  const productById = new Map(products.map((product) => [product.id, product]));
  const routeById = new Map(routeInfo.map((route) => [route.id, route]));

  // Each customer's delivered lines per route.
  const linesOf = new Map<string, Map<string, Line[]>>();
  for (const row of totals) {
    const product = productById.get(row.productId);
    if (!product || !routeById.has(row.routeId)) continue;
    const byRoute = linesOf.get(row.customerId) ?? new Map<string, Line[]>();
    const lines = byRoute.get(row.routeId) ?? [];
    lines.push({ productId: product.id, name: product.shortName || product.name, quantity: Number(row.quantity), unit: product.unit, amount: Number(row.amount), order: product.displayOrder });
    byRoute.set(row.routeId, lines);
    linesOf.set(row.customerId, byRoute);
  }

  const candidates: DeliveryCandidate[] = [];
  let noConsent = 0;
  let noDeliveryOptIn = 0;
  let noNumber = 0;
  let tooLong = 0;
  const excluded: DeliveryAudience["excluded"] = [];
  const wholeDayItemsText = new Map<string, string>();

  for (const customer of customers) {
    const byRoute = linesOf.get(customer.id);
    if (!byRoute || byRoute.size === 0) continue;

    // The customer's routes in the day's order: morning first, then by code.
    const places: Place[] = [...byRoute.entries()]
      .map(([routeId, lines]) => {
        const route = routeById.get(routeId)!;
        return {
          pickId: deliveryPickId(customer.id, routeId),
          customerId: customer.id,
          customerCode: customer.code,
          customerName: customer.name,
          routeId,
          routeLabel: `${route.code} - ${route.name}`,
          shift: route.shift,
          vehicleId: route.vehicle.id,
          vehicleLabel: `${route.vehicle.code} - ${route.vehicle.name}`,
          itemsText: buildDeliveredItemsText(sortLines(lines)),
          amount: total(lines),
        };
      })
      .sort((a, b) => (a.shift === b.shift ? a.routeLabel.localeCompare(b.routeLabel, undefined, { numeric: true }) : a.shift === "MORNING" ? -1 : 1));

    const wholeDay = new Map<string, Line>();
    for (const lines of byRoute.values()) {
      for (const line of lines) {
        const sum = wholeDay.get(line.productId);
        wholeDay.set(line.productId, sum ? { ...sum, quantity: sum.quantity + line.quantity, amount: sum.amount + line.amount } : { ...line });
      }
    }
    wholeDayItemsText.set(customer.id, buildDeliveredItemsText(sortLines([...wholeDay.values()])));

    const leave = (reason: string, only?: Place) => {
      for (const place of only ? [only] : places) {
        const { itemsText: _itemsText, ...rest } = place;
        void _itemsText;
        excluded.push({ ...rest, reason });
      }
    };

    if (!customer.whatsappOptInAt) {
      noConsent += 1;
      leave("No WhatsApp consent");
      continue;
    }
    // Delivery updates are a separate opt-in: general WhatsApp consent is not enough.
    if (!customer.deliveryUpdatesOptInAt) {
      noDeliveryOptIn += 1;
      leave("Not opted in to delivery updates");
      continue;
    }
    const phone = normalizeIndianMobile(customer.mobile);
    if (!phone.ok) {
      noNumber += 1;
      leave("No usable mobile number");
      continue;
    }

    let customerTooLong = false;
    for (const place of places) {
      // A template value has a length limit; a delivery with an unusually long list is left out and counted.
      if (place.itemsText.length > MAX_NOTICE_TEXT) {
        customerTooLong = true;
        leave("Too many products for one message", place);
        continue;
      }
      candidates.push({ ...place, recipient: phone.msisdn });
    }
    if (customerTooLong) tooLong += 1;
  }

  return { candidates, noConsent, noDeliveryOptIn, noNumber, tooLong, delivered: linesOf.size, excluded, wholeDayItemsText };
}

const shortHash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 12);

function baseKey(day: string, customerId: string, routeId: string): string {
  return deliveryDedupeKey(day, shortHash(customerId), shortHash(routeId));
}

// Every message already queued on `day` for these customers, split by the route delivery
// it belongs to (old whole-day messages included, see assignDayMessages).
async function messagesByDelivery(day: string, places: Array<Pick<Place, "customerId" | "routeId" | "itemsText" | "amount">>, wholeDayItemsText: Map<string, string>) {
  const customerIds = [...new Set(places.map((place) => place.customerId))];
  const rows =
    customerIds.length === 0
      ? []
      : await withDbTimeout(
          prisma.notificationOutbox.findMany({
            where: { template: "delivery_completed_v1", customerId: { in: customerIds }, dedupeKey: { startsWith: deliveryDayPrefix(day) } },
            select: { customerId: true, status: true, dedupeKey: true, createdAt: true, variables: true },
          }),
          "Loading delivery message status",
          20_000,
        );

  const messagesOf = new Map<string, DayMessage[]>();
  for (const row of rows) {
    const variables = (row.variables ?? {}) as { itemsText?: unknown; amount?: unknown };
    const list = messagesOf.get(row.customerId) ?? [];
    list.push({ dedupeKey: row.dedupeKey, status: row.status, createdAt: row.createdAt, itemsText: String(variables.itemsText ?? ""), amount: String(variables.amount ?? "") });
    messagesOf.set(row.customerId, list);
  }

  const result = new Map<string, DayMessage[]>();
  for (const customerId of customerIds) {
    const own = places.filter((place) => place.customerId === customerId);
    const assigned = assignDayMessages(
      own.map((place) => ({ routeId: place.routeId, baseKey: baseKey(day, customerId, place.routeId), itemsText: place.itemsText, amount: place.amount })),
      messagesOf.get(customerId) ?? [],
      { key: legacyDeliveryDedupeKey(day, shortHash(customerId)), wholeDayItemsText: wholeDayItemsText.get(customerId) ?? "" },
    );
    for (const [routeId, messages] of assigned) result.set(deliveryPickId(customerId, routeId), messages);
  }
  return result;
}

// Every delivery made on `day`, with whether its message has been queued, sent, or has
// changed since it was sent. The outbox is read by the same keys the queue uses, so "sent"
// here always means exactly what the duplicate guard sees.
export async function getDeliveryStatus(cityId: string, day: string) {
  const audience = await planDeliveryUpdates(cityId, day);
  const messages = await messagesByDelivery(day, audience.candidates, audience.wholeDayItemsText);

  const rows: DeliveryStatusRow[] = [
    ...audience.candidates.map((candidate) => ({
      pickId: candidate.pickId,
      customerId: candidate.customerId,
      code: candidate.customerCode,
      name: candidate.customerName,
      routeId: candidate.routeId,
      routeLabel: candidate.routeLabel,
      vehicleId: candidate.vehicleId,
      vehicleLabel: candidate.vehicleLabel,
      amount: candidate.amount,
      state: deliveryState(latestDayMessage(messages.get(candidate.pickId) ?? []), candidate),
      reason: "",
    })),
    ...audience.excluded.map((row) => ({
      pickId: row.pickId,
      customerId: row.customerId,
      code: row.customerCode,
      name: row.customerName,
      routeId: row.routeId,
      routeLabel: row.routeLabel,
      vehicleId: row.vehicleId,
      vehicleLabel: row.vehicleLabel,
      amount: row.amount,
      state: "CANNOT" as const,
      reason: row.reason,
    })),
  ];

  // Active routes with no entry saved for the day, so the office knows the board is not complete yet.
  const [routes, entered] = await withDbTimeout(
    Promise.all([
      prisma.route.findMany({ where: { cityId, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
      prisma.dailyRouteEntry.findMany({ where: { entryDate: new Date(`${day}T00:00:00.000Z`), route: { cityId } }, select: { routeId: true } }),
    ]),
    "Loading route entries",
    20_000,
  );
  const enteredIds = new Set(entered.map((entry) => entry.routeId));
  const missingRoutes = routes.filter((route) => !enteredIds.has(route.id)).map((route) => `${route.code} - ${route.name}`);
  return { rows, sample: audience.candidates[0] ?? null, missingRoutes };
}

export type DeliveryEnqueueResult = { batchId: string; queued: number; alreadyQueued: number; unchanged: number };

// Queues the delivery-completed message for exactly the deliveries chosen (a customer on
// a route). It re-plans on the server and only ever NARROWS to the chosen ones, so a
// customer without consent, a number, delivery-updates opt-in, or a delivery on that route
// that day is ignored even if named. One message per delivery, however many times it is
// pressed; with `again`, a second one only for a delivery that changed after its message was sent.
export async function enqueueDeliveryUpdates(input: {
  cityId: string;
  day: string;
  pickIds: string[];
  again?: boolean;
}): Promise<DeliveryEnqueueResult> {
  assertNotificationsEnabled();

  const audience = await planDeliveryUpdates(input.cityId, input.day);
  const chosen = new Set(input.pickIds);
  const picked = audience.candidates.filter((candidate) => chosen.has(candidate.pickId));
  // Messages are matched against ALL of a picked customer's deliveries that day, exactly as
  // the board does: an old whole-day message is placed by comparing it with every route, so
  // sending only the evening delivery must still see the morning one it belongs to.
  const pickedCustomers = new Set(picked.map((candidate) => candidate.customerId));
  const messages = await messagesByDelivery(
    input.day,
    audience.candidates.filter((candidate) => pickedCustomers.has(candidate.customerId)),
    audience.wholeDayItemsText,
  );

  const batchId = randomUUID();
  const rows: Prisma.NotificationOutboxCreateManyInput[] = [];
  let alreadyQueued = 0;
  let unchanged = 0;

  for (const candidate of picked) {
    const own = messages.get(candidate.pickId) ?? [];
    const base = baseKey(input.day, candidate.customerId, candidate.routeId);
    let dedupeKey = base;
    if (input.again) {
      if (deliveryState(latestDayMessage(own), candidate) !== "CHANGED") {
        unchanged += 1;
        continue;
      }
      dedupeKey = nextDeliveryAgainKey(base, own.map((message) => message.dedupeKey));
    } else if (own.length > 0) {
      alreadyQueued += 1;
      continue;
    }
    rows.push({
      customerId: candidate.customerId,
      recipient: candidate.recipient,
      template: "delivery_completed_v1",
      // The figures are stored as they were when queued, so the message says exactly what
      // the office saw and ticked even if an entry is corrected later.
      variables: { date: deliveryDateText(input.day, candidate.shift), itemsText: candidate.itemsText, amount: candidate.amount.toFixed(2) } as Prisma.InputJsonValue,
      dedupeKey,
      batchId,
    });
  }

  const created =
    rows.length > 0
      ? await withDbTimeout(prisma.notificationOutbox.createMany({ data: rows, skipDuplicates: true }), "Queueing delivery updates", 20_000)
      : { count: 0 };

  await logAudit(prisma, {
    cityId: input.cityId,
    entityType: "NotificationOutbox",
    entityId: null,
    action: "QUEUE_DELIVERY_UPDATES",
    summary: `Queued ${created.count} WhatsApp delivery update(s) for ${readableDay(input.day)}${input.again ? " (sent again)" : ""}`,
    after: { batchId, day: input.day, queued: created.count, chosen: input.pickIds.length, eligible: picked.length, again: Boolean(input.again) },
  });

  return { batchId, queued: created.count, alreadyQueued: alreadyQueued + (rows.length - created.count), unchanged };
}
