"use client";

import { cn } from "@/lib/utils";

// Small pieces shared by the reconciliation screens.

export function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function formatDate(date: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) {
  return new Date(`${date}T00:00:00.000Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });
}

export const shortDate = (date: string) => formatDate(date, { day: "numeric", month: "short" });

export function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: Array<{ key: T; label: string }>; value: T; onChange: (key: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-fit max-w-full flex-wrap gap-1 rounded-lg border border-surface-border bg-surface-muted p-1">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={value === option.key}
          onClick={() => onChange(option.key)}
          className={cn(
            "h-8 rounded-md px-3 text-sm font-medium transition-colors",
            value === option.key ? "bg-surface text-accent-soft-text" : "text-text-secondary hover:text-text-primary",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export const dateInputClass =
  "h-10 rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition-colors focus:border-accent";

export const stockInputClass =
  "h-10 w-full min-w-0 rounded-md border border-surface-border-strong bg-surface px-2 text-right text-sm font-semibold tabular-nums text-text-primary outline-none focus:border-accent";
