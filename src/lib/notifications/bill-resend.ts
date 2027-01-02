// Sending one bill again on WhatsApp, after it has already gone out (or failed).
//
// Bulk bill runs key each message by the bill id, so a month can never be queued
// twice by accident. A resend is a deliberate, one-customer act: it gets its own
// key, "<billId>:resend:<n>", so it sits beside the first message instead of
// colliding with it, and two clicks at the same moment work out the same <n> and
// the unique index keeps only one of them.
//
// Pure rules only, so they can be tested without a database.

export type BillMessageRow = {
  dedupeKey: string;
  status: "PENDING" | "SENDING" | "SENT" | "FAILED" | "CANCELLED";
  createdAt: Date;
  // The last date to pay the message carried (YYYY-MM-DD), when it had one.
  dueDate: string | null;
};

// A second message within this window is refused unless the earlier one failed or
// was cancelled: it is almost always a double click, not a customer asking twice.
export const RESEND_COOLDOWN_MS = 10 * 60 * 1000;

export function isResendKey(dedupeKey: string): boolean {
  return dedupeKey.includes(":resend:");
}

// Rows that belong to this bill: the first message (keyed by the bill id) and any resends.
export function belongsToBill(dedupeKey: string, billId: string): boolean {
  return dedupeKey === billId || dedupeKey.startsWith(`${billId}:resend:`);
}

// The key for the next message. A bill never messaged before uses its own id, so a
// later bulk run sees it as already sent and does not message the customer again.
export function nextBillMessageKey(billId: string, rows: BillMessageRow[]): string {
  const own = rows.filter((row) => belongsToBill(row.dedupeKey, billId));
  if (own.length === 0) return billId;
  const highest = own.reduce((max, row) => {
    const match = /:resend:(\d+)$/.exec(row.dedupeKey);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `${billId}:resend:${highest + 1}`;
}

// Why a message cannot be sent right now, or null when it can.
export function resendBlockReason(rows: BillMessageRow[], now: Date): string | null {
  if (rows.some((row) => row.status === "PENDING" || row.status === "SENDING")) {
    return "This bill is already waiting to be sent. It goes out with the next send run.";
  }
  const recent = rows.some(
    (row) => row.status === "SENT" && now.getTime() - row.createdAt.getTime() < RESEND_COOLDOWN_MS,
  );
  if (recent) {
    return "This bill was sent in the last 10 minutes. Wait a few minutes before sending it again.";
  }
  return null;
}

// The last date to pay offered for the new message: the one the latest message
// carried, as long as it has not passed. Otherwise the office has to choose again.
export function suggestedDueDate(rows: BillMessageRow[], todayIst: string): string {
  const latest = [...rows]
    .filter((row) => row.dueDate)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return latest?.dueDate && latest.dueDate >= todayIst ? latest.dueDate : "";
}

// What a bulk Send bills run does with one bill, given the bill messages it already has
// (any bill template): a bill never messaged gets its first message; one already
// messaged is left alone, unless the run is a "send again", in which case it gets the
// next resend key under the same guards as a single resend.
export type BulkBillDecision = { key: string; resend: boolean } | { alreadySent: true } | { blocked: string };

export function bulkBillDecision(billId: string, rows: BillMessageRow[], options: { sendAgain: boolean; now: Date }): BulkBillDecision {
  const own = rows.filter((row) => belongsToBill(row.dedupeKey, billId));
  if (own.length === 0) return { key: billId, resend: false };
  if (!options.sendAgain) return { alreadySent: true };
  const blocked = resendBlockReason(own, options.now);
  if (blocked) return { blocked };
  return { key: nextBillMessageKey(billId, own), resend: true };
}
