// Labels, colours, formatting and links shared by the Billing Desk components.
// Kept in one place so a wording or colour change is made once.

import type { DeskBillStatus, WhatsAppState } from "@/lib/billing-desk";
import type { DeskRoute } from "@/lib/billing-desk-data";
import { cn } from "@/lib/utils";

export const STATUS_LABEL: Record<DeskBillStatus, string> = { DRAFT: "Draft", GENERATED: "Generated", LOCKED: "Locked" };

export const STATUS_BADGE: Record<DeskBillStatus, string> = {
  DRAFT: "bg-status-warning-bg text-status-warning-text",
  GENERATED: "bg-status-info-bg text-status-info-text",
  LOCKED: "bg-surface-muted text-text-secondary",
};

// What a status change does, shown in the confirmation before it happens.
export const STATUS_EFFECT: Record<DeskBillStatus, string> = {
  LOCKED: "Locks with the payments received so far. The closing balance carries into next month's opening, and Daily Entry for this route and month can no longer be changed.",
  GENERATED: "Opens the bill again. Received is worked out again from every verified payment, and Daily Entry for this route and month can be changed again.",
  DRAFT: "Takes the bill back to draft. The customer's bill link stops opening it, and it is left out of WhatsApp runs until it is generated again.",
};

export const WHATSAPP: Record<WhatsAppState, { label: string; tone: string; hint: string }> = {
  SENT: { label: "Sent", tone: "text-status-success-text", hint: "" },
  QUEUED: { label: "Queued", tone: "text-status-info-text", hint: "" },
  FAILED: { label: "Failed", tone: "text-status-danger-text", hint: "print this bill" },
  NOT_SENT: { label: "Not sent", tone: "text-text-secondary", hint: "has number and consent" },
  NO_MOBILE: { label: "No mobile", tone: "text-status-warning-text", hint: "print this bill" },
  NO_CONSENT: { label: "No consent", tone: "text-status-warning-text", hint: "print this bill" },
};

export const PAYMENT_MODES = [
  { value: "CASH", label: "Cash" },
  { value: "UPI", label: "UPI" },
  { value: "BANK_TRANSFER", label: "Bank" },
  { value: "CHEQUE", label: "Cheque" },
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number]["value"];

// ---------------------------------------------------------------------------
// Class names
// ---------------------------------------------------------------------------

export const buttonClass =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-surface-border-strong bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:border-accent hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";

export const primaryButtonClass =
  "inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-accent bg-accent px-3 text-xs font-medium text-accent-contrast transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50";

export const moneyButtonClass =
  "inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-status-success-text bg-status-success-text px-3 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";

export const inputClass =
  "h-9 rounded-lg border border-surface-border-strong bg-surface px-2.5 text-sm text-text-primary outline-none transition-colors focus:border-accent";

export function chipClass(on: boolean) {
  return cn(
    "inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors",
    on ? "border-accent bg-accent-soft text-accent-soft-text" : "border-surface-border-strong bg-surface text-text-primary hover:bg-surface-muted",
  );
}

export function closingTone(amount: number) {
  return amount > 0 ? "text-status-danger-text" : "text-status-success-text";
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function monthLabel(month: string) {
  return new Date(`${month}-01T00:00:00.000Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function shiftMonth(month: string, delta: number) {
  const [year, monthIndex] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthIndex - 1 + delta, 1)).toISOString().slice(0, 7);
}

export function dateTimeLabel(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export function dayLabel(isoDate: string) {
  return new Date(`${isoDate}T00:00:00.000Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function todayIst() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export function routeLabel(route: DeskRoute | undefined) {
  return route ? `${route.code} · ${route.name}` : "";
}

export function routeMeta(route: DeskRoute) {
  return [route.shift.toLowerCase(), route.vehicleLabel || "no vehicle", route.driverName ? `driver ${route.driverName}` : ""].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------------
// Links and printing
// ---------------------------------------------------------------------------

export const deskUrl = (month: string) => `/billing-desk?month=${month}`;

export const summaryPrintUrl = (month: string, routeId?: string) => `/monthly-bills/summary?month=${month}${routeId ? `&routeId=${routeId}` : ""}`;

export const billsPrintUrl = (month: string, routeId: string, billIds?: string[]) =>
  `/billing-desk/print?month=${month}&routeId=${routeId}${billIds && billIds.length > 0 ? `&ids=${billIds.join(",")}` : ""}`;

// A real window name (and no noopener) makes a second print click reuse the
// open preview instead of piling up tabs. Same name as Monthly Bills.
const PRINT_WINDOW = "bsm-print-preview";

export function openPrint(url: string) {
  window.open(url, PRINT_WINDOW);
}
