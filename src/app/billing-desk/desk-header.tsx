"use client";

import Link from "next/link";
import { formatMoney } from "@/app/format-money";
import type { DeskCounts, DeskTotals } from "@/lib/billing-desk";
import { cn } from "@/lib/utils";
import { inputClass, shiftMonth } from "./ui";

// Month switcher, search and the way back to Monthly Bills.
export function DeskToolbar({
  month,
  search,
  onMonth,
  onSearch,
}: {
  month: string;
  search: string;
  onMonth: (month: string) => void;
  onSearch: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-1 text-sm font-semibold text-text-primary">Billing Desk</h2>
      <div className="flex items-center rounded-lg border border-surface-border-strong bg-surface">
        <button type="button" onClick={() => onMonth(shiftMonth(month, -1))} aria-label="Previous month" className="h-9 w-9 text-text-secondary hover:text-text-primary">
          ‹
        </button>
        <input
          type="month"
          value={month}
          onChange={(event) => event.target.value && onMonth(event.target.value)}
          aria-label="Billing month"
          className="h-9 border-x border-surface-border bg-transparent px-2 text-sm font-medium text-text-primary outline-none"
        />
        <button type="button" onClick={() => onMonth(shiftMonth(month, 1))} aria-label="Next month" className="h-9 w-9 text-text-secondary hover:text-text-primary">
          ›
        </button>
      </div>
      <input
        type="search"
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        placeholder="House no., name, code or mobile"
        aria-label="Search bills"
        className={cn(inputClass, "min-w-0 flex-1 basis-48 sm:max-w-xs")}
      />
      <Link href={`/monthly-bills?month=${month}`} className="ml-auto text-sm text-accent hover:underline">
        Monthly Bills
      </Link>
    </div>
  );
}

// Totals of whatever is in view: all routes, or the route picked.
export function TotalsStrip({ totals, counts }: { totals: DeskTotals; counts: DeskCounts }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-surface-border bg-surface-border sm:grid-cols-3 xl:grid-cols-6">
      <Tile label="Opening" value={formatMoney(totals.openingBalance)} />
      <Tile label="Delivered" value={`+ ${formatMoney(totals.deliveryAmount)}`} />
      <Tile label="Received" value={`− ${formatMoney(totals.paymentAmount)}`} tone="text-status-success-text" />
      <Tile label="Closing" value={formatMoney(totals.closingBalance)} tone="text-status-danger-text" />
      <Tile label="Bills" value={String(totals.count)} note={`${counts.DRAFT} draft · ${counts.GENERATED} generated · ${counts.LOCKED} locked`} />
      <Tile label="WhatsApp" value={`${counts.sent} sent`} tone="text-status-success-text" note={`${counts.failed} failed · ${counts.queued} queued · ${counts.toPrint} to print`} />
    </div>
  );
}

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div className="bg-surface px-3.5 py-2.5">
      <div className="text-xs text-text-secondary">{label}</div>
      <div className={cn("text-lg font-semibold tabular-nums text-text-primary", tone)}>{value}</div>
      {note ? <div className="text-xs text-text-secondary">{note}</div> : null}
    </div>
  );
}

export function Notice({ notice }: { notice: { ok: boolean; text: string } | null }) {
  if (!notice) return null;
  return (
    <p role="status" className={cn("rounded-md px-3 py-2 text-sm", notice.ok ? "bg-status-success-bg text-status-success-text" : "bg-status-danger-bg text-status-danger-text")}>
      {notice.text}
    </p>
  );
}
