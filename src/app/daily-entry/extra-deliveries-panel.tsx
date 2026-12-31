"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  removeExtraDeliveryAction,
  saveExtraDeliveryAction,
  searchExtraCustomersAction,
} from "@/app/daily-entry/actions";
import { PrimaryButton, SecondaryButton } from "@/components/admin/buttons";
import { Dialog } from "@/components/admin/dialog";
import { SearchInput } from "@/components/admin/search-input";
import type { DailyEntryExtraLine, DailyEntryOccasionalProduct } from "@/lib/daily-entry";
import type { ExtraSearchResult } from "@/lib/extra-deliveries";

type Editing = {
  customerId: string;
  customerCode: string;
  customerName: string;
  usualRoute: string | null;
  isNew: boolean;
  quantities: Record<string, string>;
  rates: Record<string, string>;
};

function money(value: number): string {
  return `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function qty(value: string | number): string {
  return String(Math.round(Number(value) * 1000) / 1000);
}

// Deliveries on this route to customers who are not on its sequence: a one-off,
// a customer from the other shift, or covering for another vehicle. They are
// recorded on the route that carried the milk, so its vehicle reconciles, and
// they go on the customer's one monthly bill. Saved one at a time here, never
// through the grid, so saving the route can't lose them.
export function ExtraDeliveriesPanel({
  routeId,
  entryDate,
  extras,
  products,
}: {
  routeId: string;
  entryDate: string;
  extras: DailyEntryExtraLine[];
  products: DailyEntryOccasionalProduct[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ExtraSearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [removing, setRemoving] = useState<DailyEntryExtraLine | null>(null);
  const [pending, startTransition] = useTransition();
  const searchSeq = useRef(0);

  useEffect(() => {
    if (!searchOpen) return;
    const seq = ++searchSeq.current;
    if (query.trim().length < 2) return;
    const timer = window.setTimeout(async () => {
      const next = await searchExtraCustomersAction(routeId, entryDate, query);
      if (seq !== searchSeq.current) return;
      if (next.status === "ok") {
        setResults(next.results);
        setSearchError(null);
      } else {
        setSearchError(next.message);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, searchOpen, routeId, entryDate]);

  // Results only count for a query long enough to have been searched.
  const shownResults = query.trim().length >= 2 ? results : [];

  const rateOf = (productId: string) => products.find((product) => product.id === productId)?.defaultRate ?? "0";

  const openEdit = (line: DailyEntryExtraLine) => {
    setMessage(null);
    setEditing({
      customerId: line.customerId,
      customerCode: line.customerCode,
      customerName: line.customerName,
      usualRoute: line.usualRoute,
      isNew: false,
      quantities: Object.fromEntries(line.items.map((item) => [item.productId, qty(item.quantity)])),
      rates: Object.fromEntries(line.items.map((item) => [item.productId, item.rate])),
    });
  };

  const pick = (result: ExtraSearchResult) => {
    const existing = extras.find((line) => line.customerId === result.customerId);
    setSearchOpen(false);
    setQuery("");
    setResults([]);
    if (existing) {
      openEdit(existing);
      return;
    }
    setEditing({
      customerId: result.customerId,
      customerCode: result.customerCode,
      customerName: result.name,
      usualRoute: result.usualRoute,
      isNew: true,
      quantities: {},
      rates: {},
    });
  };

  const save = () => {
    if (!editing) return;
    const lines = products
      .map((product) => ({
        productId: product.id,
        quantity: Number(editing.quantities[product.id] ?? 0) || 0,
        rateSnapshot: Number(editing.rates[product.id] ?? rateOf(product.id)),
      }))
      .filter((line) => line.quantity > 0 || editing.quantities[line.productId] !== undefined);
    if (editing.isNew && !lines.some((line) => line.quantity > 0)) {
      setMessage({ tone: "error", text: "Enter what was delivered." });
      return;
    }
    startTransition(async () => {
      const result = await saveExtraDeliveryAction({ routeId, entryDate, customerId: editing.customerId, products: lines });
      if (result.status === "success") {
        setEditing(null);
        setMessage({ tone: "success", text: result.message ?? "Saved." });
        router.refresh();
      } else {
        setMessage({ tone: "error", text: result.message ?? "Unable to save." });
      }
    });
  };

  const remove = () => {
    if (!removing) return;
    startTransition(async () => {
      const result = await removeExtraDeliveryAction({ routeId, entryDate, customerId: removing.customerId });
      setRemoving(null);
      setMessage({ tone: result.status === "success" ? "success" : "error", text: result.message ?? "" });
      if (result.status === "success") router.refresh();
    });
  };

  const editTotal = editing
    ? products.reduce(
        (sum, product) => sum + (Number(editing.quantities[product.id] ?? 0) || 0) * Number(editing.rates[product.id] ?? rateOf(product.id)),
        0,
      )
    : 0;

  return (
    <section className="mt-4 rounded-xl border border-surface-border bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-border px-4 py-3">
        <div>
          <h2 className="text-sm font-medium text-text-primary">
            Extra deliveries {extras.length > 0 ? <span className="tabular-nums text-text-muted">· {extras.length}</span> : null}
          </h2>
          <p className="text-xs text-text-muted">Customers not on this route who were delivered by its vehicle today</p>
        </div>
        <SecondaryButton
          type="button"
          onClick={() => {
            setMessage(null);
            setSearchOpen(true);
          }}
        >
          Add extra delivery
        </SecondaryButton>
      </header>

      {extras.length === 0 ? (
        <p className="px-4 py-4 text-sm text-text-muted">None for this route and date</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-muted">
              <tr className="border-b border-surface-border">
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Usually</th>
                <th className="px-4 py-2 font-medium">Delivered</th>
                <th className="px-4 py-2 text-right font-medium">Amount</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {extras.map((line) => {
                const delivered = line.items.filter((item) => Number(item.quantity) > 0);
                const amount = line.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.rate), 0);
                return (
                  <tr key={line.customerId} className="border-b border-surface-border last:border-0">
                    <td className="px-4 py-2 text-text-primary">
                      <span className="text-text-muted">{line.customerCode}</span> {line.customerName}
                    </td>
                    <td className="px-4 py-2 text-text-secondary">{line.usualRoute ?? "Not on any route"}</td>
                    <td className="px-4 py-2 tabular-nums text-text-secondary">
                      {delivered.length > 0 ? delivered.map((item) => `${qty(item.quantity)} ${item.unit} ${item.productName}`).join(", ") : "0"}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-text-primary">{money(amount)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      <button type="button" className="text-sm text-accent hover:underline" onClick={() => openEdit(line)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="ml-3 text-sm text-status-danger-text hover:underline"
                        onClick={() => {
                          setMessage(null);
                          setRemoving(line);
                        }}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {message ? (
        <p className={`px-4 pb-3 text-sm ${message.tone === "success" ? "text-status-success-text" : "text-status-danger-text"}`}>{message.text}</p>
      ) : null}

      <Dialog
        open={searchOpen}
        title="Add extra delivery"
        description="Search any customer in this city by name, code or area"
        onClose={() => setSearchOpen(false)}
      >
        <SearchInput
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSearchError(null);
          }}
          placeholder="Name, code or area"
        />
        {searchError ? <p className="mt-3 text-sm text-status-danger-text">{searchError}</p> : null}
        <ul className="mt-3 divide-y divide-surface-border">
          {shownResults.map((result) => (
            <li key={result.customerId}>
              <button
                type="button"
                disabled={result.onThisRoute}
                onClick={() => pick(result)}
                className="flex w-full items-center justify-between gap-3 px-2 py-2 text-left hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span>
                  <span className="block text-sm text-text-primary">
                    <span className="text-text-muted">{result.customerCode}</span> {result.name}
                  </span>
                  <span className="block text-xs text-text-muted">
                    {result.onThisRoute ? "Already on this route" : `Usually: ${result.usualRoute ?? "not on any route"}`}
                    {result.area ? ` · ${result.area}` : ""}
                  </span>
                </span>
                {result.hasExtraToday ? <span className="text-xs text-text-secondary">Has an extra today</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {query.trim().length >= 2 && shownResults.length === 0 && !searchError ? (
          <p className="mt-3 text-sm text-text-muted">No matching customers</p>
        ) : null}
      </Dialog>

      <Dialog
        open={editing !== null}
        title={editing ? `${editing.isNew ? "Add" : "Edit"} extra delivery` : ""}
        description={editing ? `${editing.customerCode} ${editing.customerName} · Usually: ${editing.usualRoute ?? "not on any route"}` : undefined}
        onClose={() => setEditing(null)}
        footer={
          <>
            <SecondaryButton type="button" onClick={() => setEditing(null)} disabled={pending}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="button" onClick={save} disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </PrimaryButton>
          </>
        }
      >
        {editing ? (
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 gap-y-2 text-sm">
              {products.map((product) => (
                <div key={product.id} className="contents">
                  <span className="text-text-primary">{product.name}</span>
                  <span className="tabular-nums text-text-muted">₹{Number(editing.rates[product.id] ?? product.defaultRate)}/{product.unit}</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.25"
                    value={editing.quantities[product.id] ?? ""}
                    placeholder="0"
                    onChange={(event) =>
                      setEditing((prev) => (prev ? { ...prev, quantities: { ...prev.quantities, [product.id]: event.target.value } } : prev))
                    }
                    className="h-9 w-24 rounded-lg border border-surface-border-strong bg-surface-muted px-2 text-right tabular-nums text-text-primary outline-none focus:border-accent focus:bg-surface"
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-between border-t border-surface-border pt-3 text-sm">
              <span className="text-text-secondary">Total</span>
              <span className="tabular-nums text-text-primary">{money(editTotal)}</span>
            </div>
            {message?.tone === "error" ? <p className="text-sm text-status-danger-text">{message.text}</p> : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={removing !== null}
        title="Remove extra delivery?"
        description={removing ? `${removing.customerCode} ${removing.customerName}. It comes off this route's delivered total and the customer's bill` : undefined}
        onClose={() => setRemoving(null)}
        footer={
          <>
            <SecondaryButton type="button" autoFocus onClick={() => setRemoving(null)} disabled={pending}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="button" onClick={remove} disabled={pending}>
              {pending ? "Removing…" : "Remove"}
            </PrimaryButton>
          </>
        }
      >
        <p className="text-sm text-text-secondary">Only the office can remove an extra delivery. Drivers can only set it to 0.</p>
      </Dialog>
    </section>
  );
}
