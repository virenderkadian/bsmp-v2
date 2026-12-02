import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// Small shared pieces of the dashboard.

export const buttonLink =
  "inline-flex h-8 shrink-0 items-center rounded-md border border-surface-border-strong bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:border-accent hover:bg-surface-muted";

export function Panel({ title, hint, action, children, className }: { title: string; hint?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-4 rounded-lg border border-surface-border bg-surface p-4", className)}>
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
          {hint ? <p className="mt-0.5 text-xs text-text-secondary">{hint}</p> : null}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} prefetch={false} className="shrink-0 text-xs font-medium text-accent underline-offset-2 hover:underline">
      {children}
    </Link>
  );
}

export function Bar({ parts, className }: { parts: Array<{ percent: number; className: string }>; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex h-2 gap-0.5 overflow-hidden rounded-full bg-surface-muted", className)}>
      {parts.map((part, index) => (
        <span key={index} className={part.className} style={{ width: `${Math.min(100, Math.max(0, part.percent))}%` }} />
      ))}
    </span>
  );
}

export function ViewSwitch({ view, date }: { view: "day" | "trends"; date?: string }) {
  const query = date ? `date=${date}` : "";
  const views = [
    { key: "day", label: "Day", href: query ? `/?${query}` : "/" },
    { key: "trends", label: "Trends", href: `/?view=trends${query ? `&${query}` : ""}` },
  ];
  return (
    <nav aria-label="Dashboard view" className="inline-flex w-fit gap-1 self-start rounded-lg border border-surface-border bg-surface-muted p-1">
      {views.map((entry) => (
        <Link
          key={entry.key}
          href={entry.href}
          prefetch={false}
          aria-current={view === entry.key ? "page" : undefined}
          className={cn(
            "inline-flex h-8 items-center rounded-md px-4 text-sm font-medium transition-colors",
            view === entry.key ? "bg-surface text-accent-soft-text" : "text-text-secondary hover:text-text-primary",
          )}
        >
          {entry.label}
        </Link>
      ))}
    </nav>
  );
}
