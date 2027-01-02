// Pure rules behind the Billing Desk screen (/billing-desk).
//
// Everything shown there is a stored field: the bill's opening, delivery,
// payment and closing amounts and its status, the customer's mobile and
// WhatsApp consent, and the bill messages in NotificationOutbox. Nothing here
// invents a "paid / part paid" state the database doesn't have.
//
// No database access, so every rule can be tested directly
// (billing-desk.test.ts). Loading lives in billing-desk-data.ts.

import { normalizeIndianMobile } from "@/lib/notifications/phone";

export type DeskBillStatus = "DRAFT" | "GENERATED" | "LOCKED";
export const DESK_BILL_STATUSES: readonly DeskBillStatus[] = ["DRAFT", "GENERATED", "LOCKED"];

// ---------------------------------------------------------------------------
// WhatsApp state, read from the queue
// ---------------------------------------------------------------------------

export type BillMessage = {
  // The bill id, or "<billId>:resend:<n>" for a resend (see bill-resend.ts).
  dedupeKey: string;
  status: "PENDING" | "SENDING" | "SENT" | "FAILED" | "CANCELLED";
  createdAt: Date;
  sentAt: Date | null;
  lastError: string | null;
};

export type WhatsAppState = "SENT" | "QUEUED" | "FAILED" | "NOT_SENT" | "NO_MOBILE" | "NO_CONSENT";

export type BillWhatsApp = {
  state: WhatsAppState;
  // When it was sent or queued, ISO; null when nothing was.
  at: string | null;
  // The provider's reason, for a failed message.
  error: string | null;
};

export function billIdOfMessage(dedupeKey: string): string {
  return dedupeKey.split(":")[0];
}

// The message that says what the customer has. A bill that went out once has
// reached the customer even if a later resend failed, so the latest SENT wins;
// otherwise the latest message that wasn't withdrawn.
export function decidingMessages(messages: BillMessage[]): Map<string, BillMessage> {
  const sent = new Map<string, BillMessage>();
  const other = new Map<string, BillMessage>();
  for (const message of messages) {
    if (message.status === "CANCELLED") continue;
    const billId = billIdOfMessage(message.dedupeKey);
    const target = message.status === "SENT" ? sent : other;
    const current = target.get(billId);
    if (!current || message.createdAt.getTime() > current.createdAt.getTime()) target.set(billId, message);
  }
  for (const [billId, message] of other) {
    if (!sent.has(billId)) sent.set(billId, message);
  }
  return sent;
}

export function billWhatsApp(
  message: BillMessage | undefined,
  customer: { mobile: string | null; whatsappOptInAt: Date | null },
): BillWhatsApp {
  if (message?.status === "SENT") return { state: "SENT", at: (message.sentAt ?? message.createdAt).toISOString(), error: null };
  if (message?.status === "PENDING" || message?.status === "SENDING") return { state: "QUEUED", at: message.createdAt.toISOString(), error: null };
  if (message?.status === "FAILED") return { state: "FAILED", at: message.createdAt.toISOString(), error: message.lastError };
  // Nothing queued: the customer record says whether it could have been.
  if (!normalizeIndianMobile(customer.mobile).ok) return { state: "NO_MOBILE", at: null, error: null };
  if (!customer.whatsappOptInAt) return { state: "NO_CONSENT", at: null, error: null };
  return { state: "NOT_SENT", at: null, error: null };
}

// The bills the customer will only get on paper.
export function needsPrintedBill(state: WhatsAppState): boolean {
  return state === "NO_MOBILE" || state === "NO_CONSENT" || state === "FAILED";
}

// ---------------------------------------------------------------------------
// Bills, totals and counts
// ---------------------------------------------------------------------------

export type DeskBill = {
  id: string;
  routeId: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  area: string | null;
  mobile: string | null;
  // Position in the month's route sequence; null when the customer was billed
  // on this route without a sequence row (removed mid-month).
  stop: number | null;
  openingBalance: number;
  deliveryAmount: number;
  paymentAmount: number;
  closingBalance: number;
  status: DeskBillStatus;
  whatsApp: BillWhatsApp;
};

export type DeskTotals = {
  count: number;
  openingBalance: number;
  deliveryAmount: number;
  paymentAmount: number;
  closingBalance: number;
};

// Summed in paise so a few hundred bills don't drift by a rupee.
export function sumDeskBills(bills: DeskBill[]): DeskTotals {
  let opening = 0;
  let delivery = 0;
  let payment = 0;
  let closing = 0;
  for (const bill of bills) {
    opening += Math.round(bill.openingBalance * 100);
    delivery += Math.round(bill.deliveryAmount * 100);
    payment += Math.round(bill.paymentAmount * 100);
    closing += Math.round(bill.closingBalance * 100);
  }
  return {
    count: bills.length,
    openingBalance: opening / 100,
    deliveryAmount: delivery / 100,
    paymentAmount: payment / 100,
    closingBalance: closing / 100,
  };
}

export type DeskCounts = Record<DeskBillStatus, number> & {
  sent: number;
  queued: number;
  failed: number;
  toPrint: number;
};

export function countDeskBills(bills: DeskBill[]): DeskCounts {
  const counts: DeskCounts = { DRAFT: 0, GENERATED: 0, LOCKED: 0, sent: 0, queued: 0, failed: 0, toPrint: 0 };
  for (const bill of bills) {
    counts[bill.status] += 1;
    if (bill.whatsApp.state === "SENT") counts.sent += 1;
    if (bill.whatsApp.state === "QUEUED") counts.queued += 1;
    if (bill.whatsApp.state === "FAILED") counts.failed += 1;
    if (needsPrintedBill(bill.whatsApp.state)) counts.toPrint += 1;
  }
  return counts;
}

export type RouteSummary = { routeId: string; bills: DeskBill[]; totals: DeskTotals; counts: DeskCounts };

// One line per route that has bills this month, in the order given.
export function summariseRoutes(routeIds: string[], bills: DeskBill[]): RouteSummary[] {
  const byRoute = new Map<string, DeskBill[]>();
  for (const bill of bills) {
    const list = byRoute.get(bill.routeId);
    if (list) list.push(bill);
    else byRoute.set(bill.routeId, [bill]);
  }
  return routeIds
    .filter((routeId) => byRoute.has(routeId))
    .map((routeId) => {
      const list = byRoute.get(routeId) ?? [];
      return { routeId, bills: list, totals: sumDeskBills(list), counts: countDeskBills(list) };
    });
}

// Route order first, then the month's stop order; customers with no stop last.
export function compareDeskBills(routeOrder: Map<string, number>) {
  return (a: DeskBill, b: DeskBill) =>
    (routeOrder.get(a.routeId) ?? 9999) - (routeOrder.get(b.routeId) ?? 9999) ||
    (a.stop ?? Number.MAX_SAFE_INTEGER) - (b.stop ?? Number.MAX_SAFE_INTEGER) ||
    a.customerName.localeCompare(b.customerName, "en", { numeric: true, sensitivity: "base" });
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export type DeskFilters = {
  status: "" | DeskBillStatus;
  // "PRINT" groups the states that need a printed bill.
  whatsApp: "" | WhatsAppState | "PRINT";
  minClosing: string;
  search: string;
};

export const NO_DESK_FILTERS: DeskFilters = { status: "", whatsApp: "", minClosing: "", search: "" };

export function matchesDeskFilters(bill: DeskBill, filters: DeskFilters): boolean {
  if (filters.status && bill.status !== filters.status) return false;
  if (filters.whatsApp === "PRINT") {
    if (!needsPrintedBill(bill.whatsApp.state)) return false;
  } else if (filters.whatsApp && bill.whatsApp.state !== filters.whatsApp) {
    return false;
  }
  const min = filters.minClosing.trim();
  if (min !== "" && Number.isFinite(Number(min)) && bill.closingBalance < Number(min)) return false;
  const needle = filters.search.trim().toLowerCase();
  if (needle) {
    const haystack = `${bill.customerName} ${bill.customerCode} ${bill.mobile ?? ""} ${bill.area ?? ""}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Status changes
// ---------------------------------------------------------------------------

// A status change from a selection of bills. Reopening a LOCKED bill is a
// per-bill decision made on that bill (see revertGeneratedBillsToDraft), so a
// bulk change to Draft or Generated leaves locked bills alone.
export function billsToChange(
  bills: Array<{ id: string; status: DeskBillStatus }>,
  next: DeskBillStatus,
  bulk: boolean,
): { change: string[]; skippedLocked: number; unchanged: number } {
  const change: string[] = [];
  let skippedLocked = 0;
  let unchanged = 0;
  for (const bill of bills) {
    if (bill.status === next) unchanged += 1;
    else if (bulk && bill.status === "LOCKED") skippedLocked += 1;
    else change.push(bill.id);
  }
  return { change, skippedLocked, unchanged };
}

// ---------------------------------------------------------------------------
// Customers on no route, grouped by the route they were last on
// ---------------------------------------------------------------------------

export type LastRouteGroup<Row> = { label: string; vehicle: string; rows: Row[]; total: number };

export function groupByLastRoute<Row extends { routeLabel: string; vehicleLabel: string; outstanding: number }>(
  rows: Row[],
): LastRouteGroup<Row>[] {
  const groups = new Map<string, LastRouteGroup<Row> & { paise: number }>();
  for (const row of rows) {
    const group = groups.get(row.routeLabel) ?? { label: row.routeLabel, vehicle: row.vehicleLabel, rows: [], total: 0, paise: 0 };
    group.rows.push(row);
    group.paise += Math.round(row.outstanding * 100);
    groups.set(row.routeLabel, group);
  }
  return [...groups.values()]
    .map(({ paise, ...group }) => ({ ...group, total: paise / 100 }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------------------
// Print URL parameters
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The ?ids= list on the print page: comma separated bill ids. Anything that is
// not an id is dropped, so a mangled link prints fewer bills, never other ones.
export function parseBillIds(value: string | undefined): string[] {
  return [...new Set((value ?? "").split(",").map((id) => id.trim()).filter((id) => UUID.test(id)))];
}

export function isMonthParam(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value));
}
