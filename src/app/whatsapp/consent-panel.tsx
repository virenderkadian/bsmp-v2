"use client";

import { useActionState, useMemo, useState } from "react";
import { bulkOptInCustomers, toggleConsent, toggleUpdatesConsent, type WhatsAppActionState } from "@/app/whatsapp/actions";
import { UpdatesOptInCard } from "@/app/whatsapp/updates-optin-card";
import { ActionButton, PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { routeOptionsFor, vehicleOptionsFor, type PickerRow } from "@/app/whatsapp/recipient-filter";
import { SearchInput } from "@/components/admin/search-input";
import { SelectInput } from "@/components/admin/select-input";
import { cn } from "@/lib/utils";
import type { ConsentCustomer, ConsentSummary } from "@/lib/notifications/consent";

const initialState: WhatsAppActionState = { status: "idle" };

// Timezone pinned for the same reason as in outbox-panel.tsx: an unpinned
// format renders as UTC on the server and IST in the browser, which is a
// hydration mismatch — and near midnight IST it also names the wrong day.
function formatDate(value: Date | null) {
  if (!value) return null;
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

type Filter = "all" | "optedIn" | "notAsked" | "unreachable";

// One row's columns: customer, WhatsApp consent, delivery updates, payment updates, action.
const ROW_GRID = "md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,1.1fr)_auto] md:items-center md:gap-4";

export function ConsentPanel({
  canSend,
  summary,
  customers,
}: {
  canSend: boolean;
  summary: ConsentSummary;
  customers: ConsentCustomer[];
}) {
  const [toggleState, toggleAction] = useActionState(toggleConsent, initialState);
  const [updatesState, updatesAction] = useActionState(toggleUpdatesConsent, initialState);
  const [bulkState, bulkAction, bulkPending] = useActionState(bulkOptInCustomers, initialState);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [routeId, setRouteId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [showBulk, setShowBulk] = useState(false);

  // Each dropdown offers only what the other still allows, so no combination comes up empty.
  const pickerRows = useMemo<PickerRow[]>(
    () => customers.map(({ id, code, name, routeId, routeLabel, vehicleId, vehicleLabel }) => ({ id, code, name, detail: "", routeId, routeLabel, vehicleId, vehicleLabel })),
    [customers],
  );
  const routeOptions = useMemo(() => routeOptionsFor(pickerRows, vehicleId), [pickerRows, vehicleId]);
  const vehicleOptions = useMemo(() => vehicleOptionsFor(pickerRows, routeId), [pickerRows, routeId]);

  // Route and vehicle narrow the whole screen, so the tab counts follow them.
  const scoped = useMemo(
    () =>
      customers.filter(
        (customer) => (!routeId || customer.routeId === routeId) && (!vehicleId || customer.vehicleId === vehicleId),
      ),
    [customers, routeId, vehicleId],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return scoped.filter((customer) => {
      if (filter === "unreachable" && !customer.unreachableReason) return false;
      if (filter === "optedIn" && (customer.unreachableReason || !customer.optedInAt)) return false;
      if (filter === "notAsked" && (customer.unreachableReason || customer.optedInAt)) return false;
      if (!needle) return true;

      return (
        customer.code.toLowerCase().includes(needle) ||
        customer.name.toLowerCase().includes(needle) ||
        (customer.mobile ?? "").includes(needle)
      );
    });
  }, [scoped, query, filter]);

  const countOf = (test: (customer: ConsentCustomer) => boolean) => scoped.filter(test).length;
  const tabs: Array<{ key: Filter; label: string; count: number }> = [
    { key: "all", label: "All customers", count: scoped.length },
    { key: "optedIn", label: "Opted in", count: countOf((c) => !c.unreachableReason && Boolean(c.optedInAt)) },
    { key: "notAsked", label: "Not asked yet", count: countOf((c) => !c.unreachableReason && !c.optedInAt) },
    { key: "unreachable", label: "No usable number", count: countOf((c) => Boolean(c.unreachableReason)) },
  ];

  const messages = [toggleState, bulkState, updatesState].filter(
    (state) => state.status !== "idle" && state.message,
  );

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-surface-border bg-surface p-4">
        <h2 className="text-base font-semibold text-text-primary">Customer consent</h2>
        <p className="mt-1 text-sm text-text-secondary">
          A customer can only be messaged after they agree, and the date they agreed is recorded here. Nothing is
          queued for a customer without that date.
        </p>
        <p className="mt-2 text-xs text-text-muted tabular-nums">
          {summary.deliveryUpdatesOptedIn} allow delivery updates · {summary.paymentUpdatesOptedIn} allow payment updates
        </p>

        {summary.eligibleNotOptedIn > 0 && canSend ? (
          <div className="mt-4 rounded-md border border-surface-border bg-surface-muted p-3">
            {showBulk ? (
              <form action={bulkAction} className="space-y-3">
                <p className="text-sm text-text-primary">
                  This records consent for <strong className="font-semibold tabular-nums">{summary.eligibleNotOptedIn} customers</strong>{" "}
                  who have a usable number and were never asked. Anyone who previously opted out is left alone.
                </p>
                <input
                  name="confirm"
                  placeholder="Type OPT IN ALL to confirm"
                  aria-label="Type OPT IN ALL to confirm"
                  className="h-10 w-full rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition placeholder:text-text-muted focus:border-accent sm:max-w-xs"
                  autoComplete="off"
                />
                <div className="flex gap-2">
                  <PrimaryButton type="submit" disabled={bulkPending}>
                    {bulkPending ? "Opting in…" : "Confirm"}
                  </PrimaryButton>
                  <SecondaryButton type="button" onClick={() => setShowBulk(false)}>
                    Cancel
                  </SecondaryButton>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-text-secondary">
                  <span className="font-medium tabular-nums text-text-primary">{summary.eligibleNotOptedIn} customers</span>{" "}
                  have a usable number and were never asked.
                </p>
                <SecondaryButton type="button" onClick={() => setShowBulk(true)}>
                  Opt in all {summary.eligibleNotOptedIn}
                </SecondaryButton>
              </div>
            )}
          </div>
        ) : null}

        {messages.length > 0 ? (
          <div role="status" className="mt-3 space-y-1">
            {messages.map((state, index) => (
              <p
                key={index}
                className={cn("text-sm", state.status === "error" ? "text-status-danger-text" : "text-status-success-text")}
              >
                {state.message}
              </p>
            ))}
          </div>
        ) : null}
      </section>

      <details className="group rounded-lg border border-surface-border bg-surface">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
          <span>
            <span className="block text-sm font-medium text-text-primary">Delivery and payment updates</span>
            <span className="block text-xs text-text-secondary">
              Record consent for many customers at once, by route or vehicle
            </span>
          </span>
          <span className="text-xs text-text-muted group-open:hidden">Show</span>
          <span className="hidden text-xs text-text-muted group-open:inline">Hide</span>
        </summary>
        <div className="space-y-4 border-t border-surface-border p-4">
          <UpdatesOptInCard canSend={canSend} kind="delivery" />
          <UpdatesOptInCard canSend={canSend} kind="payment" />
        </div>
      </details>

      <section className="space-y-3">
        <div role="tablist" aria-label="Filter customers by consent" className="flex flex-wrap gap-2">
          {tabs.map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.key)}
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-md border px-3 text-sm transition-colors",
                  active
                    ? "border-accent bg-accent-soft font-medium text-accent-soft-text"
                    : "border-surface-border-strong bg-surface text-text-secondary hover:bg-surface-muted",
                )}
              >
                {tab.label}
                <span className="tabular-nums text-text-muted">{tab.count}</span>
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr]">
          <SearchInput
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by code, name or mobile number"
          />
          <SelectInput
            aria-label="Route"
            value={routeId}
            onChange={(event) => setRouteId(event.target.value)}
            placeholder="All routes"
            options={routeOptions}
          />
          <SelectInput
            aria-label="Vehicle"
            value={vehicleId}
            onChange={(event) => setVehicleId(event.target.value)}
            placeholder="All vehicles"
            options={vehicleOptions}
          />
        </div>

        <div className="max-h-[65vh] overflow-y-auto overscroll-contain rounded-lg border border-surface-border bg-surface">
          <div
            className={cn(
              "sticky top-0 z-10 hidden border-b border-surface-border bg-surface-muted px-4 py-2 text-xs font-medium text-text-secondary",
              ROW_GRID,
              "md:grid",
            )}
          >
            <span>Customer</span>
            <span>WhatsApp consent</span>
            <span>Delivery updates</span>
            <span>Payment updates</span>
            <span className="text-right">Consent</span>
          </div>

          <ul className="divide-y divide-surface-border">
            {filtered.map((customer) => {
              const optedInOn = formatDate(customer.optedInAt);
              const reachable = !customer.unreachableReason;

              return (
                <li key={customer.id} className={cn("flex flex-col gap-2 px-4 py-3", ROW_GRID)}>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text-primary">{customer.name}</p>
                    <p className="truncate text-xs tabular-nums text-text-secondary">
                      {customer.code}
                      {customer.mobile ? ` · ${customer.mobile}` : ""}
                    </p>
                  </div>

                  <div className="text-sm">
                    {customer.unreachableReason ? (
                      <span className="text-status-danger-text">{customer.unreachableReason}</span>
                    ) : optedInOn ? (
                      <span className="text-status-success-text">Opted in · {optedInOn}</span>
                    ) : (
                      <span className="text-text-secondary">Not asked yet</span>
                    )}
                  </div>

                  {(["delivery", "payment"] as const).map((kind) => {
                    const on = kind === "delivery" ? customer.deliveryOptedInAt : customer.paymentOptedInAt;
                    const onDate = formatDate(on);
                    const canChange = canSend && reachable && Boolean(customer.optedInAt);

                    return (
                      <div key={kind} className="flex items-center justify-between gap-2 md:justify-start">
                        <span className="text-xs text-text-secondary md:hidden">
                          {kind === "delivery" ? "Delivery updates" : "Payment updates"}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className={cn("text-sm", onDate ? "text-status-success-text" : "text-text-muted")}>
                            {onDate ? `On · ${onDate}` : reachable && customer.optedInAt ? "Off" : "–"}
                          </span>
                          {canChange ? (
                            <form action={updatesAction}>
                              <input type="hidden" name="customerId" value={customer.id} />
                              <input type="hidden" name="kind" value={kind} />
                              <input type="hidden" name="optIn" value={on ? "false" : "true"} />
                              <ActionButton type="submit" aria-label={`${on ? "Turn off" : "Turn on"} ${kind} updates for ${customer.name}`}>
                                {on ? "Turn off" : "Turn on"}
                              </ActionButton>
                            </form>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}

                  <div className="flex md:justify-end">
                    {canSend && reachable ? (
                      <form action={toggleAction}>
                        <input type="hidden" name="customerId" value={customer.id} />
                        <input type="hidden" name="optIn" value={customer.optedInAt ? "false" : "true"} />
                        <ActionButton type="submit" aria-label={`${customer.optedInAt ? "Opt out" : "Opt in"} ${customer.name}`}>
                          {customer.optedInAt ? "Opt out" : "Opt in"}
                        </ActionButton>
                      </form>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          {filtered.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-text-secondary">No customers match.</p>
          ) : null}
        </div>

        <p className="text-xs text-text-muted tabular-nums">
          Showing {filtered.length} of {customers.length}{routeId || vehicleId ? " · filtered by route or vehicle" : ""}
        </p>
      </section>
    </div>
  );
}
