"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CashPositionDialog, CashSaleDialog, DeliveredDialog, formatQuantity } from "@/app/dashboard-dialogs";
import { Bar, buttonLink, Panel, TextLink } from "@/app/dashboard-ui";
import { DashboardVehicles } from "@/app/dashboard-vehicles";
import { formatMoney } from "@/app/format-money";
import { OutstandingDialog } from "@/app/outstanding-dialog";
import type { DashboardPayload } from "@/lib/dashboard";
import type { DeliveryMessageSummary } from "@/lib/notifications/delivery-status";
import { attentionItems, type AttentionItem, buildVehicleRows, cashPosition, owedByRoute, sameRoutesAverage, trendDays } from "@/lib/dashboard-view";
import { cn } from "@/lib/utils";

type Open = { kind: "delivered" | "cashSale" | "cashPosition" } | { kind: "owed"; routeId?: string } | null;

const shortDate = (value: string) =>
  new Date(`${value}T00:00:00.000Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const tileClass =
  "flex min-w-0 flex-col gap-1.5 rounded-lg border border-surface-border bg-surface p-4 text-left transition-colors hover:border-accent hover:bg-surface-muted";

function TileBody({ label, value, note, compare, tone }: { label: string; value: string; note: string; compare: string; tone?: string }) {
  return (
    <>
      <span className="text-xs font-medium text-text-secondary">{label}</span>
      <span className={cn("break-words text-xl font-semibold tabular-nums md:text-2xl", tone ?? "text-text-primary")}>{value}</span>
      <span className="text-xs text-text-primary">{note}</span>
      <span className="mt-auto border-t border-surface-border pt-2 text-xs text-text-secondary">{compare}</span>
    </>
  );
}

function ProgressRow({ title, figure, note, done, href, onClick }: { title: string; figure: string; note: string; done: number; href?: string; onClick?: () => void }) {
  const body: ReactNode = (
    <>
      <span className="flex justify-between gap-2 text-sm">
        <span className="font-medium text-text-primary">{title}</span>
        <span className="text-text-secondary">{note}</span>
      </span>
      <Bar parts={[{ percent: done, className: done >= 100 ? "bg-status-success-text" : "bg-accent" }]} />
      <span className="text-xs tabular-nums text-text-secondary">{figure}</span>
    </>
  );
  const className = "-m-2 flex flex-col gap-1.5 rounded-md p-2 text-left transition-colors hover:bg-surface-muted";
  return href ? (
    <Link href={href} prefetch={false} className={className}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {body}
    </button>
  );
}

export function DashboardDay({ payload, canRemind, deliveryMessages }: { payload: DashboardPayload; canRemind: boolean; deliveryMessages: DeliveryMessageSummary | null }) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const date = payload.today;

  const rows = buildVehicleRows(payload);
  const cash = cashPosition(rows);
  const attention: AttentionItem[] = [...attentionItems(payload, rows, formatMoney)];
  if (deliveryMessages && (deliveryMessages.notSent > 0 || deliveryMessages.failed > 0)) {
    const { notSent, failed, vehicles } = deliveryMessages;
    attention.push({
      key: "delivery-messages",
      tone: failed > 0 ? "danger" : "warning",
      figure: String(notSent + failed),
      title: notSent + failed === 1 ? "delivery message not sent" : "delivery messages not sent",
      detail: [failed > 0 ? `${failed} failed` : "", ...vehicles.map((vehicle) => `${vehicle.label} ${vehicle.notSent}`)].filter(Boolean).join(" · "),
      action: "Open Today",
      href: `/whatsapp?tab=today&date=${payload.today}`,
    });
  }
  const owed = owedByRoute(payload.outstandingCustomers);
  const trend = trendDays(payload.routeDayTotals, date);
  const usual = sameRoutesAverage(payload.routeDayTotals, date);
  const bills = payload.previousMonthBills;
  const billCount = bills.issued + bills.draft;
  const collected = Number(payload.collectedThisMonth);
  const due = Number(bills.dueAtClose);
  const monthStart = `${date.slice(0, 7)}-01`;
  const highest = Math.max(1, ...trend.days.map((day) => day.quantity));
  const products = [...payload.deliveredByProduct].sort((a, b) => Number(b.amount) - Number(a.amount));
  const topAmount = Math.max(1, ...products.map((product) => Number(product.amount)));
  const entered = payload.routesEnteredToday;
  const routes = payload.totalActiveRoutes;
  const reconciled = payload.vehiclesReconciledToday;
  const vehicles = payload.totalReconciliationVehicles;
  const today = trend.days[13].quantity;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[1.9fr_1fr]">
        <Panel title="Needs attention" hint="Most urgent first. A line disappears once it is dealt with">
          {attention.length === 0 ? (
            <p className="text-sm text-status-success-text">Nothing needs attention for this date</p>
          ) : (
            <ul className="-my-1 max-h-96 divide-y divide-surface-border overflow-y-auto">
              {attention.map((item) => {
                const tone = item.tone === "danger" ? "text-status-danger-text" : "text-status-warning-text";
                return (
                  <li key={item.key} className="flex flex-wrap items-center gap-3 py-3 sm:flex-nowrap">
                    <span aria-hidden="true" className={cn("h-2 w-2 shrink-0 rounded-full", item.tone === "danger" ? "bg-status-danger-text" : "bg-status-warning-text")} />
                    <div className="min-w-48 flex-1">
                      <p className="text-sm text-text-primary">
                        <span className={cn("font-semibold tabular-nums", tone)}>{item.figure}</span> {item.title}
                      </p>
                      <p className="mt-0.5 text-xs text-text-secondary">{item.detail}</p>
                    </div>
                    <Link href={item.href} prefetch={false} className={buttonLink}>
                      {item.action}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel title="How far the day has got">
          <div className="flex flex-col gap-5">
            <ProgressRow
              title="Daily entry"
              note={entered >= routes ? "Done" : `${routes - entered} to go`}
              figure={`${entered} of ${plural(routes, "route")}`}
              done={percent(entered, routes)}
              href={`/daily-entry?entryDate=${date}`}
            />
            <ProgressRow
              title="Stock reconciliation"
              note={reconciled >= vehicles ? "Done" : `${vehicles - reconciled} to go`}
              figure={`${reconciled} of ${plural(vehicles, "vehicle")}`}
              done={percent(reconciled, vehicles)}
              href={`/reconciliation?cycleDate=${date}`}
            />
            <ProgressRow
              title="Vehicle cash handed in"
              note={cash.vehicles === 0 ? "Nothing reconciled" : cash.toGo >= 0.005 ? `${formatMoney(cash.toGo)} net to go` : "Done"}
              figure={`${formatMoney(cash.received)} of ${formatMoney(cash.sale)}`}
              done={cash.vehicles === 0 ? 0 : cash.toGo < 0.005 ? 100 : percent(cash.received, cash.sale)}
              onClick={() => setOpen({ kind: "cashPosition" })}
            />
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <button type="button" className={tileClass} onClick={() => setOpen({ kind: "delivered" })}>
          <TileBody
            label="Delivered"
            value={formatMoney(payload.deliveredValueToday)}
            note={`${formatQuantity(payload.deliveredQuantityToday)} units · ${plural(entered, "route")}`}
            compare={usual === null ? "No earlier week to compare" : `Same routes, 7-day average ${formatMoney(usual)}`}
          />
        </button>
        <button type="button" className={tileClass} onClick={() => setOpen({ kind: "cashSale" })}>
          <TileBody
            label="Cash sale"
            value={formatMoney(payload.cashSaleTotalToday)}
            note={`From ${plural(reconciled, "reconciled vehicle")}`}
            compare={cash.shortage >= 0.005 ? `Includes a ${formatMoney(cash.shortage)} shortage` : "No shortage"}
            tone={cash.shortage >= 0.005 ? "text-status-danger-text" : undefined}
          />
        </button>
        <Link href={`/payments?status=VERIFIED&dateFrom=${date}&dateTo=${date}`} prefetch={false} className={tileClass}>
          <TileBody
            label="Collected from customers"
            value={formatMoney(payload.paymentsCollectedToday)}
            note={plural(payload.paymentCountToday, "verified payment")}
            compare={`This month so far ${formatMoney(collected)}`}
            tone="text-status-success-text"
          />
        </Link>
        <button type="button" className={tileClass} onClick={() => setOpen({ kind: "owed" })}>
          <TileBody
            label="Customers owe"
            value={formatMoney(payload.customerOutstandingTotal)}
            note={`${plural(payload.outstandingCustomers.length, "customer")}, as of now`}
            compare={`10 biggest balances hold ${formatMoney(owed.topTen)}`}
          />
        </button>
      </div>

      <DashboardVehicles rows={rows} products={payload.dailyEntryProducts} date={date} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title={`${bills.label}’s bills`}
          hint={plural(billCount, "bill")}
          action={<TextLink href={`/monthly-bills?month=${bills.month}`}>Open bills</TextLink>}
        >
          <Bar
            className="h-3"
            parts={[
              { percent: percent(bills.locked, billCount), className: "bg-status-success-text" },
              { percent: percent(bills.awaitingLock, billCount), className: "bg-status-warning-text" },
              { percent: percent(bills.draft, billCount), className: "bg-surface-border-strong" },
            ]}
          />
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-text-secondary">
            {[
              [bills.locked, "locked", "bg-status-success-text"],
              [bills.awaitingLock, "not locked yet", "bg-status-warning-text"],
              [bills.draft, "draft", "bg-surface-border-strong"],
            ].map(([count, label, color]) => (
              <span key={label} className="inline-flex items-center gap-2">
                <span aria-hidden="true" className={cn("h-2.5 w-2.5 rounded-sm", color as string)} />
                <span className="font-semibold text-text-primary">{count}</span> {label}
              </span>
            ))}
          </p>
          <div className="flex flex-col gap-2 border-t border-surface-border pt-4">
            <p className="flex justify-between gap-3 text-sm">
              <span className="font-medium text-text-primary">Collected since {shortDate(monthStart)}</span>
              <span className="font-semibold tabular-nums text-text-primary">{due > 0 ? `${percent(collected, due)}%` : "–"}</span>
            </p>
            <Bar className="h-3" parts={[{ percent: percent(collected, due), className: "bg-accent" }]} />
            <p className="flex flex-wrap justify-between gap-x-3 text-xs tabular-nums text-text-secondary">
              <span>{formatMoney(collected)} received</span>
              <span>
                of {formatMoney(due)} due when {bills.label} closed
              </span>
            </p>
          </div>
        </Panel>

        <Panel
          title="Where the money is owed"
          hint={`Top routes of ${formatMoney(payload.customerOutstandingTotal)}, as of now`}
          action={
            <button type="button" onClick={() => setOpen({ kind: "owed" })} className="shrink-0 text-xs font-medium text-accent underline-offset-2 hover:underline">
              All {plural(payload.outstandingCustomers.length, "customer")}
            </button>
          }
        >
          {owed.routes.length === 0 ? (
            <p className="text-sm text-text-secondary">No customer owes anything right now</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {owed.routes.slice(0, 4).map((route) => (
                <li key={route.routeId}>
                  <button
                    type="button"
                    onClick={() => setOpen({ kind: "owed", routeId: route.routeId })}
                    className="-mx-2 flex w-[calc(100%+1rem)] flex-col gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-muted"
                  >
                    <span className="flex justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate font-medium text-text-primary">{route.label}</span>
                      <span className="shrink-0 font-semibold tabular-nums text-text-primary">{formatMoney(route.total)}</span>
                    </span>
                    <Bar parts={[{ percent: percent(route.total, owed.routes[0].total), className: "bg-accent" }]} />
                    <span className="text-xs text-text-secondary">{plural(route.count, "customer")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-surface-border pt-3">
            <span className="text-xs tabular-nums text-text-secondary">Biggest single balance {formatMoney(owed.biggest)}</span>
            {canRemind ? (
              <Link href="/whatsapp?send=reminder" prefetch={false} className={buttonLink}>
                Send reminders
              </Link>
            ) : null}
          </div>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Panel title="Delivered, last 14 days" hint="Units per day" action={<TextLink href={`/?view=trends&date=${date}`}>Compare vehicles</TextLink>}>
          <div
            role="img"
            aria-label={`Units delivered per day from ${shortDate(trend.days[0].date)} to ${shortDate(date)}; ${formatQuantity(today)} on the last day`}
            className="flex h-32 items-end gap-1.5"
          >
            {trend.days.map((day) => (
              <span
                key={day.date}
                title={`${shortDate(day.date)}: ${formatQuantity(day.quantity)} units`}
                className={cn("flex-1 rounded-t bg-accent", day.date !== date && "opacity-30")}
                style={{ height: `${(day.quantity / highest) * 100}%` }}
              />
            ))}
          </div>
          <p className="flex justify-between gap-3 text-xs tabular-nums text-text-secondary">
            <span>{shortDate(trend.days[0].date)}</span>
            <span>{trend.average === null ? "" : `Earlier days average ${Math.round(trend.average).toLocaleString("en-IN")}`}</span>
            <span>
              {shortDate(date)}: {formatQuantity(today)}
            </span>
          </p>
        </Panel>

        <Panel
          title="What went out"
          hint={`Delivered on routes, by product, ${shortDate(date)}`}
          action={
            <button type="button" onClick={() => setOpen({ kind: "cashSale" })} className="shrink-0 text-xs font-medium text-accent underline-offset-2 hover:underline">
              Cash sale by product
            </button>
          }
        >
          {products.length === 0 ? (
            <p className="text-sm text-text-secondary">Nothing delivered yet</p>
          ) : (
            <ul className="flex max-h-48 flex-col gap-3 overflow-y-auto">
              {products.map((product) => (
                <li key={product.productId} className="flex flex-col gap-1.5">
                  <span className="flex justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-medium text-text-primary">{product.name}</span>
                    <span className="shrink-0 tabular-nums text-text-secondary">
                      {formatQuantity(product.quantity)} {product.unit} · <span className="font-semibold text-text-primary">{formatMoney(product.amount)}</span>
                    </span>
                  </span>
                  <Bar parts={[{ percent: percent(Number(product.amount), topAmount), className: "bg-accent" }]} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <p className="text-center text-xs text-text-secondary">
        {plural(payload.activeRoutes, "route")} · {plural(payload.activeCustomers, "customer")} · {plural(payload.activeVehicles, "vehicle")} ·{" "}
        {plural(payload.activeProducts, "product")}
      </p>

      {open?.kind === "delivered" ? <DeliveredDialog date={date} rows={payload.deliveredByProduct} onClose={close} /> : null}
      {open?.kind === "cashSale" ? <CashSaleDialog payload={payload} onClose={close} /> : null}
      {open?.kind === "cashPosition" ? <CashPositionDialog date={date} rows={rows} onClose={close} /> : null}
      {open?.kind === "owed" ? <OutstandingDialog customers={payload.outstandingCustomers} initialRouteId={open.routeId} onClose={close} /> : null}
    </div>
  );
}
