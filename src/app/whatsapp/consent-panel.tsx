"use client";

import { useActionState, useMemo, useState } from "react";
import { bulkOptInCustomers, type WhatsAppActionState } from "@/app/whatsapp/actions";
import { CustomerSections, NumberList, ReachableList } from "@/app/whatsapp/consent-customer-list";
import { activeFilterKeys, applyFilters, NO_FILTERS } from "@/app/whatsapp/consent-filters";
import { ConsentToolbar } from "@/app/whatsapp/consent-toolbar";
import { isReachable, isWrongNumber, matchesSearch, routeSummaries, sharedNumberCustomers, totals } from "@/app/whatsapp/consent-view";
import { UpdatesOptInCard } from "@/app/whatsapp/updates-optin-card";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { MasterTabs } from "@/components/admin/master-tabs";
import type { ConsentCustomer } from "@/lib/notifications/consent";
import { cn } from "@/lib/utils";

const initialState: WhatsAppActionState = { status: "idle" };

type View =
  | { type: "overview" }
  | { type: "route"; routeId: string }
  | { type: "missing" | "wrong" | "shared" | "notAsked" };

const ROUTE_GRID = "md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,2fr)_6rem_5rem_5rem] md:items-center md:gap-4";
const CARD = "rounded-lg border border-surface-border bg-surface";

function Bar({ parts, className }: { parts: Array<{ share: number; tone: string }>; className?: string }) {
  return (
    <div className={cn("flex h-2 gap-0.5 overflow-hidden rounded-full bg-surface-muted", className)} aria-hidden="true">
      {parts.map((part, index) => (
        <div key={index} className={part.tone} style={{ width: `${part.share * 100}%` }} />
      ))}
    </div>
  );
}

const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0);

function Legend({ tone, count, text }: { tone: string; count: number; text: string }) {
  return (
    <span className="flex items-center gap-2 text-sm text-text-secondary">
      <span className={cn("h-2.5 w-2.5 shrink-0 rounded-sm", tone)} />
      <span className="font-medium tabular-nums text-text-primary">{count}</span>
      {text}
    </span>
  );
}

function MessageCard({ title, detail, on, of, action }: { title: string; detail: string; on: number; of: number; action?: React.ReactNode }) {
  return (
    <div className={cn(CARD, "flex flex-col gap-3 p-4")}>
      <div>
        <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
        <p className="text-xs text-text-secondary">{detail}</p>
      </div>
      <p className="text-sm text-text-secondary">
        <span className="text-2xl font-semibold tabular-nums text-text-primary">{on}</span> of {of} on
      </p>
      <Bar parts={[{ share: share(on, of), tone: "bg-status-success-text" }]} />
      {action}
    </div>
  );
}

function Attention({ count, title, detail, button, onOpen }: { count: number; title: string; detail: string; button: string; onOpen: () => void }) {
  if (count === 0) return null;
  return (
    <li className="flex flex-wrap items-center gap-4 px-4 py-3">
      <span className="w-12 text-xl font-semibold tabular-nums text-status-warning-text">{count}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-text-primary">{title}</p>
        <p className="text-xs text-text-secondary">{detail}</p>
      </div>
      <SecondaryButton type="button" onClick={onOpen}>
        {button}
      </SecondaryButton>
    </li>
  );
}

export function ConsentPanel({ canSend, customers }: { canSend: boolean; customers: ConsentCustomer[] }) {
  const [view, setView] = useState<View>({ type: "overview" });
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [tab, setTab] = useState<"routes" | "customers">("routes");
  const [updatesKind, setUpdatesKind] = useState<"delivery" | "payment" | null>(null);
  const [message, setMessage] = useState<WhatsAppActionState>(initialState);
  const [showBulk, setShowBulk] = useState(false);
  const [bulkState, bulkAction, bulkPending] = useActionState(bulkOptInCustomers, initialState);

  const counts = useMemo(() => totals(customers), [customers]);
  const routes = useMemo(() => routeSummaries(customers), [customers]);
  const shared = useMemo(() => sharedNumberCustomers(customers), [customers]);
  const sharedIds = useMemo(() => new Set(shared.map((customer) => customer.id)), [shared]);
  const filtered = useMemo(() => applyFilters(customers, filters, sharedIds), [customers, filters, sharedIds]);

  const open = (next: View) => {
    setMessage(initialState);
    setQuery("");
    setFilters(NO_FILTERS);
    setView(next);
  };

  const feedback = [message, bulkState].filter((state) => state.status !== "idle" && state.message);
  const messages =
    feedback.length > 0 ? (
      <div role="status" className="space-y-1">
        {feedback.map((state, index) => (
          <p key={index} className={cn("text-sm", state.status === "error" ? "text-status-danger-text" : "text-status-success-text")}>
            {state.message}
          </p>
        ))}
      </div>
    ) : null;

  const back = (
    <button type="button" onClick={() => open({ type: "overview" })} className="self-start text-sm font-medium text-accent hover:underline">
      ← All routes
    </button>
  );

  if (view.type === "route") {
    const route = routes.find((entry) => entry.routeId === view.routeId);
    const members = customers.filter((customer) => customer.routeId === view.routeId);

    return (
      <div className="flex flex-col gap-4">
        {back}
        <div>
          <h2 className="text-base font-semibold text-text-primary">
            {route?.routeLabel}
            {route?.vehicleLabel ? ` · ${route.vehicleLabel}` : ""}
          </h2>
          <p className="text-sm tabular-nums text-text-secondary">
            {members.length} customers · {route?.reachable ?? 0} reachable · {route?.missing ?? 0} without a usable number
          </p>
          <Bar
            className="mt-2"
            parts={[
              { share: share(route?.reachable ?? 0, members.length), tone: "bg-status-success-text" },
              { share: share(route?.missing ?? 0, members.length), tone: "bg-status-warning-text" },
            ]}
          />
        </div>
        <ConsentToolbar customers={members} query={query} onQuery={setQuery} filters={filters} onFilters={setFilters} placeholder="Search this route" withinRoute />
        {messages}
        <CustomerSections customers={applyFilters(members, filters, sharedIds).filter((customer) => matchesSearch(customer, query))} canSend={canSend} report={setMessage} />
      </div>
    );
  }

  if (view.type !== "overview") {
    return (
      <div className="flex flex-col gap-4">
        {back}
        {messages}
        {view.type === "missing" ? (
          <NumberList
            title="On a route, no usable number"
            hint="Grouped by route, in delivery order. Saving a number does not record consent"
            customers={customers
              .filter((customer) => !isReachable(customer) && customer.routeId)
              .sort((a, b) => a.routeLabel.localeCompare(b.routeLabel) || a.sequenceNo - b.sequenceNo)}
            report={setMessage}
          />
        ) : null}
        {view.type === "wrong" ? (
          <NumberList title="Numbers typed wrong" hint="Saved, but not a valid Indian mobile" customers={customers.filter(isWrongNumber)} report={setMessage} />
        ) : null}
        {view.type === "shared" ? (
          <NumberList title="Numbers used by more than one customer" hint="Customers with the same number are next to each other" customers={shared} report={setMessage} />
        ) : null}
        {view.type === "notAsked" ? (
          <ReachableList customers={customers.filter((customer) => isReachable(customer) && !customer.optedInAt)} canSend={canSend} report={setMessage} />
        ) : null}
      </div>
    );
  }

  // The route lines count only the customers the filters let through.
  const shownRoutes = routeSummaries(filtered);
  const found = filtered.filter((customer) => matchesSearch(customer, query));
  // Typing a name is asking for that customer, whichever tab is open.
  const showCustomers = tab === "customers" || Boolean(query.trim());
  const updateAction = (kind: "delivery" | "payment") => (
    <SecondaryButton type="button" onClick={() => setUpdatesKind(updatesKind === kind ? null : kind)}>
      {updatesKind === kind ? "Close" : "Turn on for customers"}
    </SecondaryButton>
  );

  return (
    <div className="flex flex-col gap-4">
      <section className={cn(CARD, "p-4 md:p-6")}>
        <p className="text-sm text-text-secondary">
          <span className="text-3xl font-semibold tabular-nums text-text-primary">{counts.bills}</span> of {counts.total} customers can get WhatsApp messages
        </p>
        <Bar
          className="mt-4 h-3"
          parts={[
            { share: share(counts.bills, counts.total), tone: "bg-status-success-text" },
            { share: share(counts.notAsked, counts.total), tone: "bg-accent" },
            { share: share(counts.missingOnRoute, counts.total), tone: "bg-status-warning-text" },
            { share: share(counts.missingNoRoute, counts.total), tone: "bg-text-muted" },
          ]}
        />
        <div className="mt-4 flex flex-col gap-2 md:flex-row md:flex-wrap md:gap-6">
          <Legend tone="bg-status-success-text" count={counts.bills} text="reachable and agreed" />
          {counts.notAsked > 0 ? <Legend tone="bg-accent" count={counts.notAsked} text="reachable, not agreed yet" /> : null}
          <Legend tone="bg-status-warning-text" count={counts.missingOnRoute} text="on a route, no usable number" />
          <Legend tone="bg-text-muted" count={counts.missingNoRoute} text="on no route, no usable number" />
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        <MessageCard title="Bills and reminders" detail="Monthly bill and payment reminder" on={counts.bills} of={counts.reachable} />
        <MessageCard title="Delivery updates" detail="“Your delivery is completed”" on={counts.delivery} of={counts.bills} action={updateAction("delivery")} />
        <MessageCard title="Payment updates" detail="“We received your payment”" on={counts.payment} of={counts.bills} action={updateAction("payment")} />
      </div>
      {updatesKind ? <UpdatesOptInCard key={updatesKind} canSend={canSend} kind={updatesKind} /> : null}

      {messages}

      {counts.missingOnRoute + counts.wrong + shared.length + counts.notAsked > 0 ? (
        <section className={cn(CARD, "overflow-hidden")}>
          <h2 className="border-b border-surface-border px-4 py-3 text-sm font-semibold text-text-primary">Needs your attention</h2>
          <ul className="divide-y divide-surface-border">
            <Attention count={counts.missingOnRoute} title="Customers on a route have no usable number" detail="They get no bill on WhatsApp" button="Add numbers" onOpen={() => open({ type: "missing" })} />
            <Attention count={counts.wrong} title="Numbers typed wrong" detail="Saved, but not a valid Indian mobile" button="Review" onOpen={() => open({ type: "wrong" })} />
            <Attention count={shared.length} title="Customers sharing a number" detail="One phone can receive several bills" button="Review" onOpen={() => open({ type: "shared" })} />
            <Attention count={counts.notAsked} title="Reachable customers who have not agreed" detail="Nothing is sent to them" button="Review" onOpen={() => open({ type: "notAsked" })} />
          </ul>
          {counts.notAsked > 0 && canSend ? (
            <div className="border-t border-surface-border bg-surface-muted px-4 py-3">
              {showBulk ? (
                <form action={bulkAction} className="space-y-3">
                  <p className="text-sm text-text-primary">
                    This records consent for <strong className="font-semibold tabular-nums">{counts.notAsked} customers</strong> who have a usable
                    number and were never asked. Anyone who previously opted out is left alone.
                  </p>
                  <input
                    name="confirm"
                    placeholder="Type OPT IN ALL to confirm"
                    aria-label="Type OPT IN ALL to confirm"
                    autoComplete="off"
                    className="h-10 w-full rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none focus:border-accent sm:max-w-xs"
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
                <SecondaryButton type="button" onClick={() => setShowBulk(true)}>
                  Opt in all {counts.notAsked}
                </SecondaryButton>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      <ConsentToolbar customers={customers} query={query} onQuery={setQuery} filters={filters} onFilters={setFilters} placeholder="Search any customer by code, name or number" />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <MasterTabs
          activeValue={showCustomers ? "customers" : "routes"}
          tabs={[
            { value: "routes", label: "Routes", count: shownRoutes.length },
            { value: "customers", label: "Customers", count: found.length },
          ]}
          onChange={(next) => {
            if (next === "routes") setQuery("");
            setTab(next);
          }}
        />
        {activeFilterKeys(filters).length > 0 ? (
          <p className="text-xs tabular-nums text-text-secondary">
            Showing {found.length} of {customers.length} customers. The totals above are for the whole city
          </p>
        ) : null}
      </div>

      {showCustomers ? (
        <CustomerSections customers={found} canSend={canSend} report={setMessage} />
      ) : (
        <section className={cn(CARD, "overflow-hidden")}>
          <h2 className="border-b border-surface-border px-4 py-3 text-sm font-semibold text-text-primary">Routes, most missing numbers first</h2>
          <div className="max-h-[60vh] overflow-y-auto overscroll-contain">
            <div className={cn("sticky top-0 z-10 hidden border-b border-surface-border bg-surface-muted px-4 py-2 text-xs font-medium text-text-secondary", ROUTE_GRID, "md:grid")}>
              <span>Route</span>
              <span>Vehicle</span>
              <span>Reachable of customers</span>
              <span>No number</span>
              <span>Delivery</span>
              <span>Payment</span>
            </div>
            <ul className="divide-y divide-surface-border">
              {shownRoutes.map((route) => (
                <li key={route.routeId || "none"}>
                  <button
                    type="button"
                    onClick={() => {
                      // The route opens with the same message filters still applied.
                      setMessage(initialState);
                      setView({ type: "route", routeId: route.routeId });
                    }}
                    className={cn("flex w-full flex-col gap-2 px-4 py-3 text-left text-sm transition-colors hover:bg-surface-muted", ROUTE_GRID)}
                  >
                    <span className="font-medium text-text-primary">{route.routeLabel}</span>
                    <span className="text-text-secondary">{route.vehicleLabel || "–"}</span>
                    <span className="flex items-center gap-3">
                      <Bar
                        className="flex-1"
                        parts={[
                          { share: share(route.reachable, route.total), tone: "bg-status-success-text" },
                          { share: share(route.missing, route.total), tone: "bg-status-warning-text" },
                        ]}
                      />
                      <span className="w-20 text-right tabular-nums text-text-primary">
                        {route.reachable} / {route.total}
                      </span>
                    </span>
                    <span className={cn("tabular-nums", route.missing > 0 ? "text-status-warning-text" : "text-text-muted")}>
                      {route.missing} <span className="md:hidden">without a number</span>
                    </span>
                    <span className="tabular-nums text-text-secondary">
                      <span className="md:hidden">Delivery updates </span>
                      {route.delivery} on
                    </span>
                    <span className="tabular-nums text-text-secondary">
                      <span className="md:hidden">Payment updates </span>
                      {route.payment} on
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {shownRoutes.length === 0 ? <p className="px-4 py-6 text-center text-sm text-text-secondary">No routes</p> : null}
          </div>
        </section>
      )}
    </div>
  );
}
