"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatMoney } from "@/app/format-money";
import type { DeskBill, DeskBillStatus } from "@/lib/billing-desk";
import type { BillCard, DeskRoute } from "@/lib/billing-desk-data";
import { cn } from "@/lib/utils";
import { loadBillCard } from "./actions";
import { StatusBadge, whatsAppDetail } from "./badges";
import { PaymentForm } from "./payment-form";
import { buttonClass, closingTone, dateTimeLabel, dayLabel, monthLabel, PAYMENT_MODES, primaryButtonClass, routeLabel, STATUS_LABEL, WHATSAPP } from "./ui";

// One bill in detail: items, totals, status, a payment form, the payments and
// WhatsApp history. A panel on the right on wide screens, a bottom sheet on
// phones. Items, payments and messages load when it opens.
export function BillDrawer({
  bill,
  route,
  month,
  canChangeStatus,
  onClose,
  onStatus,
  onPrint,
  onPaymentSaved,
}: {
  bill: DeskBill;
  route: DeskRoute | undefined;
  month: string;
  canChangeStatus: boolean;
  onClose: () => void;
  onStatus: (status: DeskBillStatus) => void;
  onPrint: () => void;
  onPaymentSaved: () => void;
}) {
  const card = useBillCard(bill.id);
  useEscape(onClose);

  return (
    <>
      <button type="button" aria-label="Close bill" onClick={onClose} className="fixed inset-0 z-30 cursor-default bg-text-primary/30 sm:bg-transparent" />
      <aside
        role="dialog"
        aria-label={`Bill for ${bill.customerName}`}
        className="fixed inset-x-0 bottom-0 z-40 max-h-[92vh] overflow-y-auto rounded-t-2xl border border-surface-border bg-surface shadow-2xl sm:inset-x-auto sm:inset-y-0 sm:right-0 sm:max-h-none sm:w-[420px] sm:rounded-none sm:border-y-0 sm:border-r-0"
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-surface-border bg-surface px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-text-primary">{bill.customerName}</h2>
            <p className="text-xs text-text-secondary">{[bill.customerCode, bill.area, bill.mobile || "no mobile"].filter(Boolean).join(" · ")}</p>
            <p className="text-xs text-text-secondary">
              {routeLabel(route)} · stop {bill.stop ?? "—"} · {monthLabel(month)}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-surface-border text-lg text-text-secondary hover:bg-surface-muted">
            ×
          </button>
        </header>

        <BillAmounts bill={bill} card={card} />
        <BillStatusSection bill={bill} canChange={canChangeStatus} onStatus={onStatus} />
        <PaymentForm bill={bill} routeCode={route?.code ?? ""} onSaved={() => { card.reload(); onPaymentSaved(); }} />
        <PaymentsSection card={card} month={month} />
        <WhatsAppSection bill={bill} card={card} />

        <footer className="flex flex-wrap gap-2 px-4 py-3">
          <Link href={`/monthly-bills/${bill.id}`} className={primaryButtonClass}>
            Full bill · send on WhatsApp
          </Link>
          <button type="button" className={buttonClass} onClick={onPrint}>
            Print bill
          </button>
          <Link href={`/customers/${bill.customerId}`} className={buttonClass}>
            Customer profile
          </Link>
        </footer>
      </aside>
    </>
  );
}

type LoadedCard = { data: BillCard | null; loading: boolean; reload: () => void };

function useBillCard(billId: string): LoadedCard {
  const [data, setData] = useState<BillCard | null>(null);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadBillCard(billId).then((result) => {
      if (cancelled) return;
      setData(result);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [billId, version]);

  return { data, loading, reload: () => setVersion((value) => value + 1) };
}

function useEscape(onEscape: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onEscape();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEscape]);
}

const sectionClass = "border-b border-surface-border px-4 py-3";
const sectionTitle = "mb-1 text-xs text-text-secondary";

function BillAmounts({ bill, card }: { bill: DeskBill; card: LoadedCard }) {
  return (
    <section className={sectionClass}>
      <h3 className={sectionTitle}>Bill items</h3>
      {card.loading ? <p className="text-sm text-text-muted">Loading…</p> : null}
      {card.data?.items.map((item) => (
        <div key={item.product} className="flex justify-between gap-2 py-0.5 text-sm">
          <span className="text-text-primary">
            {item.product}{" "}
            <span className="text-text-secondary">
              {item.qty} {item.unit} × {formatMoney(item.rate)}
            </span>
          </span>
          <span className="tabular-nums">{formatMoney(item.amount)}</span>
        </div>
      ))}
      {card.data && card.data.items.length === 0 ? <p className="text-sm text-text-muted">No items on this bill</p> : null}
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-dashed border-surface-border pt-2 text-sm">
        <dt className="text-text-secondary">Opening</dt>
        <dd className="text-right tabular-nums">{formatMoney(bill.openingBalance)}</dd>
        <dt className="text-text-secondary">Delivered</dt>
        <dd className="text-right tabular-nums">+ {formatMoney(bill.deliveryAmount)}</dd>
        <dt className="text-text-secondary">Received</dt>
        <dd className="text-right tabular-nums text-status-success-text">− {formatMoney(bill.paymentAmount)}</dd>
        <dt className="font-semibold">Closing</dt>
        <dd className={cn("text-right text-base font-semibold tabular-nums", closingTone(bill.closingBalance))}>{formatMoney(bill.closingBalance)}</dd>
      </dl>
    </section>
  );
}

function BillStatusSection({ bill, canChange, onStatus }: { bill: DeskBill; canChange: boolean; onStatus: (status: DeskBillStatus) => void }) {
  return (
    <section className={sectionClass}>
      <h3 className="mb-1.5 text-xs text-text-secondary">Bill status</h3>
      {canChange ? (
        <div role="group" aria-label="Bill status" className="grid grid-cols-3 overflow-hidden rounded-lg border border-surface-border-strong">
          {(Object.keys(STATUS_LABEL) as DeskBillStatus[]).map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={bill.status === status}
              onClick={() => bill.status !== status && onStatus(status)}
              className={cn(
                "h-9 text-xs font-medium transition-colors",
                bill.status === status ? "bg-accent text-accent-contrast" : "bg-surface text-text-primary hover:bg-surface-muted",
              )}
            >
              {STATUS_LABEL[status]}
            </button>
          ))}
        </div>
      ) : (
        <StatusBadge status={bill.status} />
      )}
    </section>
  );
}

function PaymentsSection({ card, month }: { card: LoadedCard; month: string }) {
  return (
    <section className={sectionClass}>
      <h3 className={sectionTitle}>Payments from {monthLabel(month)} on</h3>
      {card.data && card.data.payments.length === 0 ? <p className="text-sm text-text-muted">None</p> : null}
      {card.data?.payments.map((payment) => (
        <div key={payment.id} className="flex items-center justify-between gap-2 py-0.5 text-sm">
          <span className="text-text-primary">
            {dayLabel(payment.date)} · {PAYMENT_MODES.find((option) => option.value === payment.mode)?.label ?? payment.mode}
            {payment.afterBill ? <span className="ml-1 text-xs text-text-secondary">after bill</span> : null}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="tabular-nums text-status-success-text">{formatMoney(payment.amount)}</span>
            <span
              className={cn(
                "rounded px-1 text-xs font-medium",
                payment.status === "VERIFIED" ? "bg-status-success-bg text-status-success-text" : "bg-status-warning-bg text-status-warning-text",
              )}
            >
              {payment.status === "VERIFIED" ? "Verified" : "Pending"}
            </span>
          </span>
        </div>
      ))}
    </section>
  );
}

function WhatsAppSection({ bill, card }: { bill: DeskBill; card: LoadedCard }) {
  const meta = WHATSAPP[bill.whatsApp.state];
  const history = card.data?.messages ?? [];
  return (
    <section className={sectionClass}>
      <h3 className={sectionTitle}>WhatsApp</h3>
      <p className="text-sm">
        <span className={cn("font-medium", meta.tone)}>{meta.label}</span> <span className="text-text-secondary">{whatsAppDetail(bill.whatsApp)}</span>
      </p>
      {history.length > 1 ? (
        <ul className="mt-1 space-y-0.5 text-xs text-text-secondary">
          {history.map((message, index) => (
            <li key={index}>
              {[dateTimeLabel(message.at), message.status.toLowerCase(), message.resend ? "resend" : "", message.error ?? ""].filter(Boolean).join(" · ")}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
