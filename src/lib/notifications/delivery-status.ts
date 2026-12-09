// The day's delivery board: every customer delivered milk that day, whether their
// "delivery completed" message has gone, and the rows grouped by route or vehicle.
// Pure, so the grouping can be tested without a database.

export type DeliveryState =
  | "SENT" // handed to WhatsApp
  | "QUEUED" // waiting, or being sent right now
  | "FAILED" // tried and rejected; retried from the Outbox
  | "CANCELLED" // withdrawn from the queue; the one-per-day rule keeps it from being queued again
  | "NOT_SENT" // can get a message and has none yet
  | "CANNOT"; // delivered, but cannot be messaged (see reason)

export type DeliveryStatusRow = {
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

export type DeliveryCounts = Record<"total" | "sent" | "queued" | "failed" | "cancelled" | "notSent" | "cannot", number>;

export type DeliveryGroup = {
  key: string;
  label: string;
  rows: DeliveryStatusRow[];
  counts: DeliveryCounts;
  // Customers in this group a "Send" shortcut would queue: can be messaged, nothing queued yet.
  sendableIds: string[];
};

export type GroupBy = "route" | "vehicle";

export function deliveryDedupeKey(day: string, customerIdHash: string): string {
  return `delivered:${day}:${customerIdHash}`;
}

export function countRows(rows: DeliveryStatusRow[]): DeliveryCounts {
  const counts: DeliveryCounts = { total: rows.length, sent: 0, queued: 0, failed: 0, cancelled: 0, notSent: 0, cannot: 0 };
  for (const row of rows) {
    if (row.state === "SENT") counts.sent += 1;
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
      const sorted = [...list].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
      const first = sorted[0];
      const label = key === "none" ? "No route" : (by === "route" ? first.routeLabel : first.vehicleLabel) || "No route";
      return { key, label, rows: sorted, counts: countRows(sorted), sendableIds: sorted.filter((row) => row.state === "NOT_SENT").map((row) => row.customerId) };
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

export type DeliveryMessageSummary = { notSent: number; failed: number; queued: number; delivered: number; vehicles: Array<{ label: string; notSent: number }> };

// The dashboard's one-line view of the board: how many are still unsent, and on which vehicles.
export function summarizeDeliveryMessages(rows: DeliveryStatusRow[]): DeliveryMessageSummary {
  const counts = countRows(rows);
  const vehicles = groupDeliveryRows(rows, "vehicle")
    .map((group) => ({ label: group.label, notSent: group.counts.notSent }))
    .filter((group) => group.notSent > 0);
  return { notSent: counts.notSent, failed: counts.failed, queued: counts.queued, delivered: counts.total, vehicles };
}
