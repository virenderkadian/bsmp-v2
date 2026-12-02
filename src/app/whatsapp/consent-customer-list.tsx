"use client";

import { useState, useTransition } from "react";
import { bulkOptInUpdatesAction, saveCustomerMobileAction, toggleConsent, toggleUpdatesConsent, type WhatsAppActionState } from "@/app/whatsapp/actions";
import { inDeliveryOrder, isReachable, type ViewCustomer } from "@/app/whatsapp/consent-view";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { cn } from "@/lib/utils";

const LIST_BOX = "max-h-[60vh] overflow-y-auto overscroll-contain";
const REACH_GRID = "md:grid md:grid-cols-[1.25rem_minmax(0,2fr)_5rem_7rem_7rem] md:items-center md:gap-4";

type Report = (state: WhatsAppActionState) => void;

function Identity({ customer, extra }: { customer: ViewCustomer; extra?: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm font-medium text-text-primary">{customer.name}</p>
      <p className="truncate text-xs tabular-nums text-text-secondary">
        {customer.code}
        {customer.sequenceNo ? ` · stop ${customer.sequenceNo}` : ""}
        {extra ? ` · ${extra}` : ""}
      </p>
    </div>
  );
}

// One customer's number, typed and saved in place. Saving never records consent.
function MobileRow({ customer, report }: { customer: ViewCustomer; report: Report }) {
  const [value, setValue] = useState(customer.mobile ?? "");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const changed = value.trim() !== (customer.mobile ?? "").trim();

  return (
    <li className="px-4 py-3">
      <form
        className="flex flex-col gap-2 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center md:gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            const result = await saveCustomerMobileAction(customer.id, value);
            if (result.status === "error") setError(result.message ?? "Unable to save.");
            else {
              setError("");
              report(result);
            }
          });
        }}
      >
        <Identity customer={customer} />
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          inputMode="tel"
          autoComplete="off"
          placeholder="10-digit mobile number"
          aria-label={`Mobile number for ${customer.name}`}
          className="h-10 w-full rounded-md border border-surface-border-strong bg-surface px-3 text-sm tabular-nums text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-accent"
        />
        <SecondaryButton type="submit" disabled={pending || !changed || !value.trim()}>
          {pending ? "Saving…" : "Save"}
        </SecondaryButton>
      </form>
      {error ? <p className="mt-1 text-sm text-status-danger-text">{error}</p> : null}
    </li>
  );
}

function Switch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "flex h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        on ? "justify-end bg-status-success-text" : "justify-start bg-text-muted",
      )}
    >
      <span className="h-5 w-5 rounded-full bg-surface" />
    </button>
  );
}

function ReachableRow({
  customer,
  selected,
  onSelect,
  canSend,
  report,
}: {
  customer: ViewCustomer;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  canSend: boolean;
  report: Report;
}) {
  const [pending, startTransition] = useTransition();
  const bills = Boolean(customer.optedInAt);

  const submit = (action: typeof toggleConsent, fields: Record<string, string>) =>
    startTransition(async () => {
      const data = new FormData();
      Object.entries({ customerId: customer.id, ...fields }).forEach(([key, value]) => data.set(key, value));
      report(await action({ status: "idle" }, data));
    });

  const toggleBills = () => {
    // Turning this off also withdraws both updates, so a slip of the finger is asked about.
    if (bills && !window.confirm(`Stop all WhatsApp messages for ${customer.name}? Delivery and payment updates turn off too.`)) return;
    submit(toggleConsent, { optIn: bills ? "false" : "true" });
  };

  return (
    <li className={cn("flex flex-col gap-2 px-4 py-3", REACH_GRID)}>
      <input
        type="checkbox"
        checked={selected}
        disabled={!bills || !canSend}
        onChange={(event) => onSelect(event.target.checked)}
        aria-label={`Select ${customer.name}`}
        className="h-4 w-4 accent-[var(--accent)] disabled:opacity-40"
      />
      <Identity customer={customer} extra={customer.mobile ?? undefined} />
      {(
        [
          { key: "bills", title: "Bills", on: bills, toggle: toggleBills, disabled: false },
          {
            key: "delivery",
            title: "Delivery updates",
            on: Boolean(customer.deliveryOptedInAt),
            toggle: () => submit(toggleUpdatesConsent, { kind: "delivery", optIn: customer.deliveryOptedInAt ? "false" : "true" }),
            disabled: !bills,
          },
          {
            key: "payment",
            title: "Payment updates",
            on: Boolean(customer.paymentOptedInAt),
            toggle: () => submit(toggleUpdatesConsent, { kind: "payment", optIn: customer.paymentOptedInAt ? "false" : "true" }),
            disabled: !bills,
          },
        ] as const
      ).map((column) => (
        <div key={column.key} className="flex items-center justify-between gap-2 md:justify-start">
          <span className="text-xs text-text-secondary md:hidden">{column.title}</span>
          <Switch
            on={column.on}
            label={`${column.title} for ${customer.name}`}
            disabled={!canSend || pending || column.disabled}
            onToggle={column.toggle}
          />
        </div>
      ))}
    </li>
  );
}

function BulkBar({ ids, onDone, report }: { ids: string[]; onDone: () => void; report: Report }) {
  const [agreed, setAgreed] = useState(false);
  const [pending, startTransition] = useTransition();

  const turnOn = (kind: "delivery" | "payment") =>
    startTransition(async () => {
      const result = await bulkOptInUpdatesAction(kind, ids, agreed);
      report(result);
      if (result.status === "success") {
        setAgreed(false);
        onDone();
      }
    });

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-surface-border bg-accent-soft px-4 py-3">
      <span className="text-sm font-medium tabular-nums text-accent-soft-text">{ids.length} selected</span>
      <label className="flex flex-1 items-center gap-2 text-sm text-text-primary">
        <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
        These customers agreed to get these updates
      </label>
      <SecondaryButton type="button" disabled={!agreed || pending} onClick={() => turnOn("delivery")}>
        Turn on delivery updates
      </SecondaryButton>
      <PrimaryButton type="button" disabled={!agreed || pending} onClick={() => turnOn("payment")}>
        Turn on payment updates
      </PrimaryButton>
    </div>
  );
}

export function NumberList({ title, hint, customers, report }: { title: string; hint: string; customers: ViewCustomer[]; report: Report }) {
  return (
    <section className="overflow-hidden rounded-lg border border-surface-border bg-surface">
      <header className="border-b border-surface-border px-4 py-3">
        <h3 className="text-sm font-semibold text-text-primary">
          {title} <span className="tabular-nums text-text-secondary">{customers.length}</span>
        </h3>
        <p className="text-xs text-text-secondary">{hint}</p>
      </header>
      <ul className={cn("divide-y divide-surface-border", LIST_BOX)}>
        {customers.map((customer) => (
          <MobileRow key={`${customer.id}:${customer.mobile ?? ""}`} customer={customer} report={report} />
        ))}
      </ul>
    </section>
  );
}

export function ReachableList({ customers, canSend, report }: { customers: ViewCustomer[]; canSend: boolean; report: Report }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectable = customers.filter((customer) => customer.optedInAt);
  // Only what is on screen can be acted on.
  const chosen = selectable.filter((customer) => selected.has(customer.id)).map((customer) => customer.id);

  return (
    <section className="overflow-hidden rounded-lg border border-surface-border bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-border px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-text-primary">
            Reachable <span className="tabular-nums text-text-secondary">{customers.length}</span>
          </h3>
          <p className="text-xs text-text-secondary">Turning bills off also turns both updates off</p>
        </div>
        {canSend && selectable.length > 0 ? (
          <SecondaryButton
            type="button"
            onClick={() => setSelected(chosen.length === selectable.length ? new Set() : new Set(selectable.map((customer) => customer.id)))}
          >
            {chosen.length === selectable.length ? "Clear selection" : `Select all ${selectable.length}`}
          </SecondaryButton>
        ) : null}
      </header>
      <div className={LIST_BOX}>
        <div className={cn("sticky top-0 z-10 hidden border-b border-surface-border bg-surface-muted px-4 py-2 text-xs font-medium text-text-secondary", REACH_GRID, "md:grid")}>
          <span />
          <span>Customer</span>
          <span>Bills</span>
          <span>Delivery updates</span>
          <span>Payment updates</span>
        </div>
        <ul className="divide-y divide-surface-border">
          {customers.map((customer) => (
            <ReachableRow
              key={customer.id}
              customer={customer}
              canSend={canSend}
              report={report}
              selected={selected.has(customer.id)}
              onSelect={(checked) =>
                setSelected((previous) => {
                  const next = new Set(previous);
                  if (checked) next.add(customer.id);
                  else next.delete(customer.id);
                  return next;
                })
              }
            />
          ))}
        </ul>
      </div>
      {chosen.length > 0 ? <BulkBar ids={chosen} onDone={() => setSelected(new Set())} report={report} /> : null}
    </section>
  );
}

// A route, or a search result: who needs a number first, then who can be reached.
export function CustomerSections({ customers, canSend, report }: { customers: ViewCustomer[]; canSend: boolean; report: Report }) {
  const ordered = inDeliveryOrder(customers);
  const missing = ordered.filter((customer) => !isReachable(customer));
  const reachable = ordered.filter(isReachable);

  if (customers.length === 0) {
    return <p className="rounded-lg border border-surface-border bg-surface px-4 py-6 text-center text-sm text-text-secondary">No customers match.</p>;
  }

  return (
    <>
      {missing.length > 0 ? (
        <NumberList title="Add missing numbers" hint="In delivery order. Saving a number does not record consent" customers={missing} report={report} />
      ) : null}
      {reachable.length > 0 ? <ReachableList customers={reachable} canSend={canSend} report={report} /> : null}
    </>
  );
}
