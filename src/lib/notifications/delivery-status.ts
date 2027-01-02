// The day's delivery board: every route delivery made that day, whether its "delivery
// completed" message has gone, and the rows grouped by route or vehicle. A customer
// delivered on two routes (milk in the morning, ghee in the evening) has a row, and gets
// a message, for each. Pure, so the grouping and matching can be tested without a database.

export type DeliveryState =
  | "SENT" // handed to WhatsApp
  | "CHANGED" // sent, but this route's delivery was changed after it went; can be sent again
  | "QUEUED" // waiting, or being sent right now
  | "FAILED" // tried and rejected; retried from the Outbox
  | "CANCELLED" // withdrawn from the queue; the one-per-delivery rule keeps it from being queued again
  | "NOT_SENT" // can get a message and has none yet
  | "CANNOT"; // delivered, but cannot be messaged (see reason)

export type DeliveryStatusRow = {
  // One customer on one route that day: `${customerId}:${routeId}`.
  pickId: string;
  customerId: string;
  code: string;
  name: string;
  routeId: string;
  routeLabel: string;
  vehicleId: string;
  vehicleLabel: string;
  amount: number;
  state: DeliveryState;
  reason: string;
};

export type DeliveryCounts = Record<"total" | "sent" | "changed" | "queued" | "failed" | "cancelled" | "notSent" | "cannot", number>;

export type DeliveryGroup = {
  key: string;
  label: string;
  rows: DeliveryStatusRow[];
  counts: DeliveryCounts;
  // Deliveries in this group a "Send" shortcut would queue: can be messaged, nothing queued yet.
  sendableIds: string[];
  // Deliveries already messaged but changed since: "Send again" queues these.
  resendIds: string[];
};

export type GroupBy = "route" | "vehicle";

export function deliveryPickId(customerId: string, routeId: string): string {
  return `${customerId}:${routeId}`;
}

export function parseDeliveryPickId(pickId: string): { customerId: string; routeId: string } | null {
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const match = new RegExp(`^(${uuid}):(${uuid})$`, "i").exec(pickId);
  return match ? { customerId: match[1], routeId: match[2] } : null;
}

// Messages sent before deliveries were messaged per route had one key per customer per
// day. They are still read, so a customer is not messaged twice for the same delivery.
export function legacyDeliveryDedupeKey(day: string, customerIdHash: string): string {
  return `delivered:${day}:${customerIdHash}`;
}

// One message per customer per route per day; a message sent again adds ":again:<n>".
export function deliveryDedupeKey(day: string, customerIdHash: string, routeIdHash: string): string {
  return `delivered:${day}:${customerIdHash}:${routeIdHash}`;
}

// Every message queued for a day starts with this.
export function deliveryDayPrefix(day: string): string {
  return `delivered:${day}:`;
}

// A message already queued, with the figures it carried.
export type DayMessage = { dedupeKey: string; status: string; createdAt: Date; itemsText: string; amount: string };

export type RouteDelivery = { routeId: string; baseKey: string; itemsText: string; amount: number };

// Which of a customer's messages for the day belong to which of their route deliveries.
// A route's own messages go to it. An old whole-day message goes to the route it
// described: to every route if it listed the whole day (counted as sent for each), else to
// the route whose items it matches, else to the first route of the day (the morning one).
export function assignDayMessages(
  routes: RouteDelivery[],
  messages: DayMessage[],
  legacy: { key: string; wholeDayItemsText: string },
): Map<string, DayMessage[]> {
  const assigned = new Map<string, DayMessage[]>(routes.map((route) => [route.routeId, []]));
  for (const message of messages) {
    const own = routes.find((route) => message.dedupeKey === route.baseKey || message.dedupeKey.startsWith(`${route.baseKey}:again:`));
    if (own) {
      assigned.get(own.routeId)!.push(message);
      continue;
    }
    if (message.dedupeKey !== legacy.key || routes.length === 0) continue;
    if (routes.length > 1 && message.itemsText === legacy.wholeDayItemsText) {
      for (const route of routes) assigned.get(route.routeId)!.push({ ...message, itemsText: route.itemsText, amount: route.amount.toFixed(2) });
      continue;
    }
    const matching = routes.find((route) => route.itemsText === message.itemsText) ?? routes[0];
    assigned.get(matching.routeId)!.push(message);
  }
  return assigned;
}

export function latestDayMessage(messages: DayMessage[]): DayMessage | undefined {
  return messages.reduce<DayMessage | undefined>((latest, message) => (!latest || message.createdAt > latest.createdAt ? message : latest), undefined);
}

// A route delivery's state. A message that went out with different items or a different
// total from what is recorded now (the entry was corrected after sending) is CHANGED, so
// the office can send it again. Only a SENT message counts: one still waiting, or failed
// and retried from the Outbox, is left alone.
export function deliveryState(latest: DayMessage | undefined, now: { itemsText: string; amount: number }): DeliveryState {
  const state = stateFromOutbox(latest?.status);
  if (latest && state === "SENT" && (latest.itemsText !== now.itemsText || latest.amount !== now.amount.toFixed(2))) return "CHANGED";
  return state;
}

// The key for sending a delivery's message again: one higher than any ":again:<n>" already
// used, so the one-row-per-key guard still stops a double press.
export function nextDeliveryAgainKey(baseKey: string, usedKeys: string[]): string {
  const prefix = `${baseKey}:again:`;
  const highest = usedKeys.reduce((max, key) => {
    if (!key.startsWith(prefix)) return max;
    const n = Number(key.slice(prefix.length));
    return Number.isInteger(n) && n > max ? n : max;
  }, 0);
  return `${prefix}${highest + 1}`;
}

export function countRows(rows: DeliveryStatusRow[]): DeliveryCounts {
  const counts: DeliveryCounts = { total: rows.length, sent: 0, changed: 0, queued: 0, failed: 0, cancelled: 0, notSent: 0, cannot: 0 };
  for (const row of rows) {
    if (row.state === "SENT") counts.sent += 1;
    else if (row.state === "CHANGED") counts.changed += 1;
    else if (row.state === "QUEUED") counts.queued += 1;
    else if (row.state === "FAILED") counts.failed += 1;
    else if (row.state === "CANCELLED") counts.cancelled += 1;
    else if (row.state === "NOT_SENT") counts.notSent += 1;
    else counts.cannot += 1;
  }
  return counts;
}

export function groupDeliveryRows(rows: DeliveryStatusRow[], by: GroupBy): DeliveryGroup[] {
  const groups = new Map<string, DeliveryStatusRow[]>();
  for (const row of rows) {
    const key = (by === "route" ? row.routeId : row.vehicleId) || "none";
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }) || a.routeLabel.localeCompare(b.routeLabel, undefined, { numeric: true }));
      const first = sorted[0];
      const label = key === "none" ? "No route" : (by === "route" ? first.routeLabel : first.vehicleLabel) || "No route";
      return {
        key,
        label,
        rows: sorted,
        counts: countRows(sorted),
        sendableIds: sorted.filter((row) => row.state === "NOT_SENT").map((row) => row.pickId),
        resendIds: sorted.filter((row) => row.state === "CHANGED").map((row) => row.pickId),
      };
    })
    .sort((a, b) => (a.key === "none" ? 1 : b.key === "none" ? -1 : a.label.localeCompare(b.label, undefined, { numeric: true })));
}

export function stateFromOutbox(status: string | undefined): DeliveryState {
  if (!status) return "NOT_SENT";
  if (status === "SENT") return "SENT";
  if (status === "PENDING" || status === "SENDING") return "QUEUED";
  if (status === "FAILED") return "FAILED";
  if (status === "CANCELLED") return "CANCELLED";
  return "NOT_SENT";
}

export type DeliveryMessageSummary = { notSent: number; changed: number; failed: number; queued: number; delivered: number; vehicles: Array<{ label: string; notSent: number }> };

// The dashboard's one-line view of the board: how many are still unsent, and on which vehicles.
export function summarizeDeliveryMessages(rows: DeliveryStatusRow[]): DeliveryMessageSummary {
  const counts = countRows(rows);
  const vehicles = groupDeliveryRows(rows, "vehicle")
    .map((group) => ({ label: group.label, notSent: group.counts.notSent }))
    .filter((group) => group.notSent > 0);
  return { notSent: counts.notSent, changed: counts.changed, failed: counts.failed, queued: counts.queued, delivered: counts.total, vehicles };
}
