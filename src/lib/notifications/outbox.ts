import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";
import { assertNotificationsEnabled } from "@/lib/notifications/config";
import { normalizeIndianMobile } from "@/lib/notifications/phone";
import { billTemplateNeedsDueDate, hindiDate, MONTHLY_BILL_TEMPLATE_KEYS, type MonthlyBillTemplateKey } from "@/lib/notifications/zoepact-templates";
import { prisma } from "@/lib/prisma";
import { withDbTimeout } from "@/lib/db-timeout";
import { bulkBillDecision, isResendKey, nextBillMessageKey, resendBlockReason, suggestedDueDate, type BillMessageRow } from "@/lib/notifications/bill-resend";

// App-facing half of the outbox: queueing work and reading its progress.
// The agent-facing half (claim/report) lives in ./dispatch.ts — different
// consumer, different auth, and deliberately kept apart so a change to how
// sending is paced can't disturb how work is queued.

export type SkippedCustomer = {
  customerCode: string;
  customerName: string;
  reason: string;
};

export type EnqueueResult = {
  batchId: string;
  queued: number;
  // Rows the unique index rejected because this exact message was queued by an
  // earlier click. Reported separately from `queued` so pressing send twice
  // reads as "nothing new to send" rather than silently appearing to work.
  alreadyQueued: number;
  skipped: SkippedCustomer[];
  // Of `queued`, how many were a second (or later) message for a bill already sent.
  resent?: number;
};

// Only bills that have actually been issued may be messaged. A DRAFT bill is
// still being worked on and its figures can change; sending one would put a
// number in a customer's hand that the office might contradict tomorrow.
const SENDABLE_BILL_STATUSES: Prisma.EnumBillingStatusFilter = { in: ["GENERATED", "LOCKED"] };

function formatBillingMonth(month: Date): string {
  // Forced to UTC because billingMonth is a @db.Date stored at UTC midnight —
  // formatting it in a local timezone west of UTC would name the previous month.
  return month.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

export type BillCandidate = {
  customerId: string;
  customerCode: string;
  customerName: string;
  recipient: string;
  billId: string;
  amountDue: string;
  routeId: string;
  routeLabel: string;
  vehicleId: string;
  vehicleLabel: string;
};

export type BillPlan = { candidates: BillCandidate[]; skipped: SkippedCustomer[] };

// Who WOULD get a bill message for the month — read-only, so the office can see
// and edit the list before anything is queued.
//
// Eligibility is deliberately strict and every exclusion is reported rather
// than silently dropped: at ~2000 customers a quiet skip is invisible, and the
// customers most likely to be excluded (no number on file, never asked for
// consent) are exactly the ones someone needs to chase.
const billForMessageSelect = {
  id: true,
  customerId: true,
  routeId: true,
  billingMonth: true,
  deliveryAmount: true,
  closingBalance: true,
  route: { select: { code: true, name: true, vehicle: { select: { id: true, code: true, name: true } } } },
  customer: {
    select: { code: true, name: true, mobile: true, whatsappOptInAt: true },
  },
} satisfies Prisma.MonthlyBillSelect;

type BillForMessage = Prisma.MonthlyBillGetPayload<{ select: typeof billForMessageSelect }>;

// One bill's eligibility, shared by the bulk run and a single resend so the two can
// never disagree about who may be messaged.
function billCandidateOf(bill: BillForMessage): { candidate: BillCandidate } | { skipped: SkippedCustomer } {
  const { customer } = bill;
  const skip = (reason: string) => ({ skipped: { customerCode: customer.code, customerName: customer.name, reason } });

  if (!customer.whatsappOptInAt) {
    return skip("No WhatsApp consent recorded");
  }

  const phone = normalizeIndianMobile(customer.mobile);
  if (!phone.ok) {
    return skip(phone.reason);
  }

  // A customer with no deliveries and nothing owed has no bill worth reading.
  // Messaging them anyway is the kind of pointless contact that earns a block,
  // and blocks are the strongest ban signal there is.
  if (Number(bill.deliveryAmount) === 0 && Number(bill.closingBalance) === 0) {
    return skip("Nothing delivered and nothing outstanding");
  }

  return {
    candidate: {
      customerId: bill.customerId,
      customerCode: customer.code,
      customerName: customer.name,
      recipient: phone.msisdn,
      billId: bill.id,
      // Decimals are passed as strings, not numbers: these round-trip through a
      // JSONB column and back, and money should not take a detour through a
      // float on the way.
      amountDue: bill.closingBalance.toString(),
      routeId: bill.routeId,
      routeLabel: `${bill.route.code} - ${bill.route.name}`,
      vehicleId: bill.route.vehicle.id,
      vehicleLabel: `${bill.route.vehicle.code} - ${bill.route.vehicle.name}`,
    },
  };
}

export async function planMonthlyBills(input: {
  cityId: string;
  billingMonth: Date;
  routeIds?: string[];
}): Promise<BillPlan> {
  const { cityId, billingMonth, routeIds } = input;

  const bills = await withDbTimeout(
    prisma.monthlyBill.findMany({
      where: {
        billingMonth,
        status: SENDABLE_BILL_STATUSES,
        route: { cityId },
        ...(routeIds && routeIds.length > 0 ? { routeId: { in: routeIds } } : {}),
      },
      select: billForMessageSelect,
      orderBy: [{ customer: { code: "asc" } }],
    }),
    "Loading bills to queue",
    15_000,
  );

  const skipped: SkippedCustomer[] = [];
  const candidates: BillCandidate[] = [];

  for (const bill of bills) {
    const result = billCandidateOf(bill);
    if ("candidate" in result) candidates.push(result.candidate);
    else skipped.push(result.skipped);
  }

  return { candidates, skipped };
}

// ---- One bill, sent again (or for the first time) from its own page ----

export type BillMessageHistory = {
  // Whether the bill may be messaged at all (issued, consent, a usable number).
  eligible: boolean;
  ineligibleReason: string | null;
  blockReason: string | null;
  recipient: string | null;
  amountDue: string;
  suggestedDueDate: string;
  messages: Array<{ id: string; status: BillMessageRow["status"]; createdAt: string; sentAt: string | null; lastError: string | null; resend: boolean }>;
};

async function loadBillMessageRows(bill: { id: string; customerId: string }) {
  const rows = await withDbTimeout(
    prisma.notificationOutbox.findMany({
      where: {
        customerId: bill.customerId,
        template: { in: [...MONTHLY_BILL_TEMPLATE_KEYS] },
        OR: [{ dedupeKey: bill.id }, { dedupeKey: { startsWith: `${bill.id}:resend:` } }],
      },
      select: { id: true, dedupeKey: true, status: true, createdAt: true, sentAt: true, lastError: true, variables: true },
      orderBy: { createdAt: "desc" },
    }),
    "Loading this bill's messages",
    15_000,
  );
  return rows.map((row) => {
    const variables = (row.variables ?? {}) as { dueDate?: unknown };
    return { ...row, dueDate: typeof variables.dueDate === "string" && variables.dueDate ? variables.dueDate : null };
  });
}

async function loadSendableBill(cityId: string, billId: string) {
  return withDbTimeout(
    prisma.monthlyBill.findFirst({
      where: { id: billId, status: SENDABLE_BILL_STATUSES, route: { cityId } },
      select: billForMessageSelect,
    }),
    "Loading the bill",
    15_000,
  );
}

function todayInIndia(now: Date): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export async function getBillMessageHistory(cityId: string, billId: string, now = new Date()): Promise<BillMessageHistory | null> {
  const bill = await loadSendableBill(cityId, billId);
  if (!bill) return null;

  const rows = await loadBillMessageRows(bill);
  const result = billCandidateOf(bill);
  return {
    eligible: "candidate" in result,
    ineligibleReason: "skipped" in result ? result.skipped.reason : null,
    blockReason: resendBlockReason(rows, now),
    recipient: "candidate" in result ? result.candidate.recipient : null,
    amountDue: bill.closingBalance.toString(),
    suggestedDueDate: suggestedDueDate(rows, todayInIndia(now)),
    messages: rows.map((row) => ({
      id: row.id,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      sentAt: row.sentAt?.toISOString() ?? null,
      lastError: row.lastError,
      resend: isResendKey(row.dedupeKey),
    })),
  };
}

// Queues one bill message to one customer. Every rule is checked again here, on
// the server, from the database: the bill must still be issued and in this city,
// the customer must still be eligible, and nothing may be waiting or just sent.
// The amount is the bill's current closing balance and the link is signed fresh
// at send time.
export async function resendMonthlyBill(input: {
  cityId: string;
  billId: string;
  template: MonthlyBillTemplateKey;
  dueDate: string;
  now?: Date;
}): Promise<{ queued: boolean; resend: boolean }> {
  assertNotificationsEnabled();
  const now = input.now ?? new Date();

  if (billTemplateNeedsDueDate(input.template)) {
    if (hindiDate(input.dueDate) === null) throw new Error("Choose the last date to pay.");
    if (input.dueDate < todayInIndia(now)) throw new Error("The last date to pay has already passed. Choose a later date.");
  }

  const bill = await loadSendableBill(input.cityId, input.billId);
  if (!bill) throw new Error("Only a generated or locked bill can be sent.");

  const result = billCandidateOf(bill);
  if ("skipped" in result) throw new Error(`This bill cannot be sent: ${result.skipped.reason}.`);
  const { candidate } = result;

  const rows = await loadBillMessageRows(bill);
  const blocked = resendBlockReason(rows, now);
  if (blocked) throw new Error(blocked);

  const dedupeKey = nextBillMessageKey(bill.id, rows);
  const resend = dedupeKey !== bill.id;

  const created = await withDbTimeout(
    prisma.notificationOutbox.createMany({
      data: [
        {
          customerId: candidate.customerId,
          recipient: candidate.recipient,
          template: input.template,
          variables: {
            customerName: candidate.customerName,
            month: bill.billingMonth.getUTCMonth() + 1,
            amountDue: candidate.amountDue,
            billId: bill.id,
            ...(billTemplateNeedsDueDate(input.template) ? { year: bill.billingMonth.getUTCFullYear(), dueDate: input.dueDate } : {}),
          } as unknown as Prisma.InputJsonValue,
          dedupeKey,
          batchId: randomUUID(),
        },
      ],
      // Two clicks at once work out the same key; the unique index keeps one.
      skipDuplicates: true,
    }),
    "Queueing the bill message",
    15_000,
  );

  if (created.count === 0) {
    throw new Error("This bill is already waiting to be sent. It goes out with the next send run.");
  }

  await logAudit(prisma, {
    cityId: input.cityId,
    entityType: "MonthlyBill",
    entityId: bill.id,
    action: resend ? "RESEND_MONTHLY_BILL" : "QUEUE_MONTHLY_BILL",
    summary: `${resend ? "Resent" : "Queued"} WhatsApp bill for ${candidate.customerCode} ${candidate.customerName}, ${formatBillingMonth(bill.billingMonth)}, amount due ${candidate.amountDue}`,
    after: { dedupeKey, recipient: candidate.recipient, amountDue: candidate.amountDue, dueDate: input.dueDate || null },
  });

  return { queued: true, resend };
}

// Queues one monthly bill message per eligible customer for the given month.
// `customerIds`, when given, narrows it to exactly those customers — the picker
// on the screen. It can only NARROW: anyone not on the eligible list is ignored,
// so a tampered request cannot message a customer the rules exclude.
export async function enqueueMonthlyBills(input: {
  cityId: string;
  billingMonth: Date;
  routeIds?: string[];
  customerIds?: string[];
  // See monthlyBillTemplateInUse(); the old template when not given.
  template?: MonthlyBillTemplateKey;
  // YYYY-MM-DD, the last date to pay. Required by every bill template but v1.
  dueDate?: string;
  // Also message customers whose bill already went out (a deliberate second send, e.g.
  // with the picture). Off: they are left alone, so a run can never double-send by accident.
  sendAgain?: boolean;
  now?: Date;
}): Promise<EnqueueResult> {
  assertNotificationsEnabled();

  const template = input.template ?? "monthly_bill_link_v1";
  const dueDate = input.dueDate ?? "";
  if (billTemplateNeedsDueDate(template) && hindiDate(dueDate) === null) {
    throw new Error("Choose the last date to pay.");
  }

  const { cityId, billingMonth, customerIds } = input;
  const plan = await planMonthlyBills(input);
  const chosen = customerIds ? new Set(customerIds) : null;
  const picked = chosen ? plan.candidates.filter((candidate) => chosen.has(candidate.customerId)) : plan.candidates;

  // Bill messages these bills already have, with any bill template: the first message
  // (keyed by the bill id) and, for a send-again run, the resends after it. Looked up by
  // key, so only this month's bills' rows come back.
  const billIds = picked.map((candidate) => candidate.billId);
  const existing =
    picked.length === 0
      ? []
      : await withDbTimeout(
          prisma.notificationOutbox.findMany({
            where: {
              template: { in: [...MONTHLY_BILL_TEMPLATE_KEYS] },
              customerId: { in: picked.map((candidate) => candidate.customerId) },
              OR: [
                { dedupeKey: { in: billIds } },
                ...(input.sendAgain === true ? billIds.map((id) => ({ dedupeKey: { startsWith: `${id}:resend:` } })) : []),
              ],
            },
            select: { dedupeKey: true, status: true, createdAt: true },
          }),
          "Checking messages already queued",
          20_000,
        );
  const rowsSoFar: BillMessageRow[] = existing.map((row) => ({ ...row, dueDate: null }));
  const now = input.now ?? new Date();
  let blocked = 0;
  const keyed: Array<{ candidate: (typeof picked)[number]; key: string; resend: boolean }> = [];
  for (const candidate of picked) {
    const decision = bulkBillDecision(candidate.billId, rowsSoFar, { sendAgain: input.sendAgain === true, now });
    if ("key" in decision) keyed.push({ candidate, key: decision.key, resend: decision.resend });
    // Already sent and this is not a send-again run: counted in alreadyQueued below.
    else if ("alreadySent" in decision) continue;
    else {
      blocked += 1;
      plan.skipped.push({ customerCode: candidate.customerCode, customerName: candidate.customerName, reason: decision.blocked });
    }
  }

  const batchId = randomUUID();
  const skipped = plan.skipped;
  const rows: Prisma.NotificationOutboxCreateManyInput[] = keyed.map(({ candidate, key }) => ({
    customerId: candidate.customerId,
    recipient: candidate.recipient,
    // Bills go out as an approved "monthly_bill_link" template: the customer
    // gets the headline figure and a View bill button. The signed link is made at
    // SEND time from billId (see zoepact-sender.ts), so it is as fresh as the
    // message and nothing secret is stored here.
    template,
    variables: {
      customerName: candidate.customerName,
      month: billingMonth.getUTCMonth() + 1,
      amountDue: candidate.amountDue,
      billId: candidate.billId,
      ...(billTemplateNeedsDueDate(template) ? { year: billingMonth.getUTCFullYear(), dueDate } : {}),
    } as unknown as Prisma.InputJsonValue,
    // The bill's own id for a first message — so re-running this for the same month
    // cannot produce a second one, whoever clicks and however many times. A "send
    // again" uses the next "<billId>:resend:<n>" instead (see bill-resend.ts).
    dedupeKey: key,
    batchId,
  }));

  // skipDuplicates relies on the plain unique index on
  // (customerId, template, dedupeKey). It would NOT dedupe against a partial
  // index — see the billsHere lesson in this repo's history — but this index is
  // unconditional, so ON CONFLICT DO NOTHING behaves as intended here.
  const created =
    rows.length > 0
      ? await withDbTimeout(
          prisma.notificationOutbox.createMany({ data: rows, skipDuplicates: true }),
          "Queueing bill messages",
          20_000,
        )
      : { count: 0 };
  // Approximate when a duplicate click raced this one; exact otherwise.
  const resent = Math.min(created.count, keyed.filter((entry) => entry.resend).length);

  await logAudit(prisma, {
    cityId,
    entityType: "NotificationOutbox",
    entityId: null,
    action: "QUEUE_MONTHLY_BILLS",
    summary: `Queued ${created.count} WhatsApp bill message(s) for ${formatBillingMonth(billingMonth)}${
      resent > 0 ? `, ${resent} of them sent again` : ""
    }${skipped.length > 0 ? `, skipped ${skipped.length}` : ""}`,
    after: { batchId, queued: created.count, resent, skipped: skipped.length, eligible: rows.length, template, sendAgain: input.sendAgain === true },
  });

  return {
    batchId,
    queued: created.count,
    // Already sent (and not a send-again run), or queued by an earlier click.
    alreadyQueued: picked.length - blocked - created.count,
    skipped,
    resent,
  };
}

export type SendableMonth = {
  // "YYYY-MM", matching the month input used elsewhere in the app.
  value: string;
  label: string;
  billCount: number;
};

// Months that actually have issued bills. Offering a free month picker would
// invite selecting a month with nothing in it and wondering why nothing sent.
export async function getSendableMonths(cityId: string): Promise<SendableMonth[]> {
  const grouped = await withDbTimeout(
    prisma.monthlyBill.groupBy({
      by: ["billingMonth"],
      where: { status: SENDABLE_BILL_STATUSES, route: { cityId } },
      _count: { _all: true },
      orderBy: { billingMonth: "desc" },
      take: 12,
    }),
    "Loading billable months",
    10_000,
  );

  return grouped.map((row) => ({
    value: row.billingMonth.toISOString().slice(0, 7),
    label: formatBillingMonth(row.billingMonth),
    billCount: row._count._all,
  }));
}

export type BatchProgress = {
  batchId: string;
  template: string;
  createdAt: Date;
  total: number;
  pending: number;
  sending: number;
  sent: number;
  failed: number;
  cancelled: number;
  lastSentAt: Date | null;
};

// Progress for the most recent batches. A run spans one to two days, so the
// screen's job is to answer "is it still going, and how far has it got" at a
// glance rather than to list two thousand rows.
export async function getRecentBatches(cityId: string, limit = 10): Promise<BatchProgress[]> {
  const grouped = await withDbTimeout(
    prisma.notificationOutbox.groupBy({
      by: ["batchId", "template", "status"],
      where: { batchId: { not: null }, customer: { cityId } },
      _count: { _all: true },
      _max: { sentAt: true, createdAt: true },
    }),
    "Loading notification batches",
    10_000,
  );

  const byBatch = new Map<string, BatchProgress>();

  for (const row of grouped) {
    if (!row.batchId) continue;

    const existing =
      byBatch.get(row.batchId) ??
      ({
        batchId: row.batchId,
        template: row.template,
        createdAt: row._max.createdAt ?? new Date(0),
        total: 0,
        pending: 0,
        sending: 0,
        sent: 0,
        failed: 0,
        cancelled: 0,
        lastSentAt: null,
      } satisfies BatchProgress);

    const count = row._count._all;
    existing.total += count;

    if (row.status === "PENDING") existing.pending += count;
    else if (row.status === "SENDING") existing.sending += count;
    else if (row.status === "SENT") existing.sent += count;
    else if (row.status === "FAILED") existing.failed += count;
    else if (row.status === "CANCELLED") existing.cancelled += count;

    if (row._max.createdAt && row._max.createdAt > existing.createdAt) {
      existing.createdAt = row._max.createdAt;
    }
    if (row._max.sentAt && (!existing.lastSentAt || row._max.sentAt > existing.lastSentAt)) {
      existing.lastSentAt = row._max.sentAt;
    }

    byBatch.set(row.batchId, existing);
  }

  return [...byBatch.values()]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit);
}

export type OutboxCounts = { waiting: number; sentToday: number; failed: number };

// The Outbox's headline figures, counted in the database across everything rather than
// from the capped lists below. "Today" is the day in India.
export async function getOutboxCounts(cityId: string, now = new Date()): Promise<OutboxCounts> {
  const offset = 5.5 * 60 * 60 * 1000;
  const today = new Date(`${new Date(now.getTime() + offset).toISOString().slice(0, 10)}T00:00:00.000Z`);
  const startOfDay = new Date(today.getTime() - offset);
  const ofCity = { customer: { cityId } };
  const [waiting, sentToday, failed] = await withDbTimeout(
    Promise.all([
      prisma.notificationOutbox.count({ where: { ...ofCity, status: { in: ["PENDING", "SENDING"] } } }),
      prisma.notificationOutbox.count({ where: { ...ofCity, status: "SENT", sentAt: { gte: startOfDay } } }),
      prisma.notificationOutbox.count({ where: { ...ofCity, status: "FAILED" } }),
    ]),
    "Counting messages",
    10_000,
  );

  return { waiting, sentToday, failed };
}

export type FailedMessage = {
  id: string;
  customerCode: string;
  customerName: string;
  recipient: string;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
};

export async function getFailedMessages(cityId: string, limit = 100): Promise<FailedMessage[]> {
  const rows = await withDbTimeout(
    prisma.notificationOutbox.findMany({
      where: { status: "FAILED", customer: { cityId } },
      select: {
        id: true,
        recipient: true,
        attempts: true,
        lastError: true,
        createdAt: true,
        customer: { select: { code: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    "Loading failed messages",
    10_000,
  );

  return rows.map((row) => ({
    id: row.id,
    customerCode: row.customer.code,
    customerName: row.customer.name,
    recipient: row.recipient,
    attempts: row.attempts,
    lastError: row.lastError,
    createdAt: row.createdAt,
  }));
}

// Puts failed rows back in the queue. Attempts are reset so the agent's own
// retry budget applies afresh — this is a human deciding to try again after
// fixing something, not the automatic backoff.
export async function retryFailed(input: { cityId: string; batchId?: string }): Promise<number> {
  assertNotificationsEnabled();

  const result = await prisma.notificationOutbox.updateMany({
    where: {
      status: "FAILED",
      customer: { cityId: input.cityId },
      ...(input.batchId ? { batchId: input.batchId } : {}),
    },
    data: { status: "PENDING", attempts: 0, lastError: null, claimedAt: null, notBefore: new Date() },
  });

  await logAudit(prisma, {
    cityId: input.cityId,
    entityType: "NotificationOutbox",
    entityId: input.batchId ?? null,
    action: "RETRY_FAILED",
    summary: `Requeued ${result.count} failed WhatsApp message(s)`,
  });

  return result.count;
}

// Withdraws everything not yet sent. The realistic trigger is noticing a
// mistake partway through a two-day run: rows already sent cannot be recalled,
// but the remainder can be stopped, and CANCELLED records that this was a
// decision rather than a failure.
export async function cancelPending(input: { cityId: string; batchId: string }): Promise<number> {
  assertNotificationsEnabled();

  const result = await prisma.notificationOutbox.updateMany({
    where: {
      batchId: input.batchId,
      status: { in: ["PENDING", "SENDING"] },
      customer: { cityId: input.cityId },
    },
    data: { status: "CANCELLED" },
  });

  await logAudit(prisma, {
    cityId: input.cityId,
    entityType: "NotificationOutbox",
    entityId: input.batchId,
    action: "CANCEL_BATCH",
    summary: `Cancelled ${result.count} unsent WhatsApp message(s)`,
  });

  return result.count;
}

export type PendingMessage = {
  id: string;
  customerCode: string;
  customerName: string;
  recipient: string;
  template: string;
  // A bill sent again from its own page rather than in a month's run.
  resend: boolean;
  createdAt: Date;
};

// Messages queued but not yet picked up. The sender takes them from the oldest,
// so this is the window to take someone off before they are sent.
export async function getPendingMessages(cityId: string, limit = 300): Promise<PendingMessage[]> {
  const rows = await withDbTimeout(
    prisma.notificationOutbox.findMany({
      where: { status: "PENDING", customer: { cityId } },
      select: {
        id: true,
        recipient: true,
        template: true,
        dedupeKey: true,
        createdAt: true,
        customer: { select: { code: true, name: true } },
      },
      orderBy: { createdAt: "asc" },
      take: limit,
    }),
    "Loading waiting messages",
    10_000,
  );

  return rows.map((row) => ({
    id: row.id,
    customerCode: row.customer.code,
    customerName: row.customer.name,
    recipient: row.recipient,
    template: row.template,
    resend: isResendKey(row.dedupeKey),
    createdAt: row.createdAt,
  }));
}

// Takes specific people off the queue. Only rows still PENDING qualify: one
// already SENDING is in flight and one SENT cannot be recalled, so those are left
// alone and simply not counted. CANCELLED records that this was a decision.
export async function cancelMessages(input: { cityId: string; ids: string[] }): Promise<number> {
  assertNotificationsEnabled();
  if (input.ids.length === 0) return 0;

  const result = await prisma.notificationOutbox.updateMany({
    where: { id: { in: input.ids }, status: "PENDING", customer: { cityId: input.cityId } },
    data: { status: "CANCELLED" },
  });

  await logAudit(prisma, {
    cityId: input.cityId,
    entityType: "NotificationOutbox",
    entityId: null,
    action: "CANCEL_MESSAGES",
    summary: `Removed ${result.count} waiting WhatsApp message(s) from the queue`,
    after: { requested: input.ids.length, cancelled: result.count },
  });

  return result.count;
}
