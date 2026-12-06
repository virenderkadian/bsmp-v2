"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { formatQuantity } from "@/app/dashboard-dialogs";
import { Bar, buttonLink, ViewSwitch } from "@/app/dashboard-ui";
import { formatRupees } from "@/app/format-money";
import { LoadingBarProvider, useLoadingBar } from "@/components/admin/loading-bar";
import {
  changePercent,
  summariseTrends,
  type ProductTrend,
  type TrendData,
  type TrendPeriod,
  type TrendSeries,
  type VehicleTrend,
} from "@/lib/sales-trends-math";
import { cn } from "@/lib/utils";

// The longer view, kept to one headline, one chart and one list. Detail opens only when asked for.

export type TrendTab = "vehicles" | "products" | "cash";

const PERIODS: Array<{ key: TrendPeriod; label: string }> = [
  { key: "7", label: "7 days" },
  { key: "30", label: "30 days" },
  { key: "month", label: "This month" },
];
const TABS: Array<{ key: TrendTab; label: string; hint: string }> = [
  { key: "vehicles", label: "Vehicles", hint: "All vehicles, charts on one scale. Open one for its detail" },
  { key: "products", label: "Products", hint: "Each product in its own unit. Open one to see which vehicle sells it" },
  { key: "cash", label: "Cash", hint: "Cash sale per vehicle and what has not been handed in" },
];

const DELIVERED = "bg-accent";
const CASH = "bg-status-warning-text";
const rowClass =
  "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t border-surface-border px-4 py-3 text-left tabular-nums";

function shortDate(date: string) {
  return new Date(`${date}T00:00:00.000Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

function trendsHref(state: { period: TrendPeriod; productId: string; tab: TrendTab; date?: string }) {
  const query = new URLSearchParams({ view: "trends", period: state.period });
  if (state.productId) query.set("product", state.productId);
  if (state.tab !== "vehicles") query.set("tab", state.tab);
  if (state.date) query.set("date", state.date);
  return `/?${query.toString()}`;
}

function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: Array<{ key: T; label: string }>; value: T; onChange: (key: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-fit gap-1 rounded-lg border border-surface-border bg-surface-muted p-1">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={value === option.key}
          onClick={() => onChange(option.key)}
          className={cn(
            "h-8 rounded-md px-4 text-sm font-medium transition-colors",
            value === option.key ? "bg-surface text-accent-soft-text" : "text-text-secondary hover:text-text-primary",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Change({ current, previous }: { current: number; previous: number }) {
  const percent = changePercent(current, previous);
  if (percent === null) return <span className="text-xs text-text-muted">New</span>;
  return (
    <span className={cn("text-xs font-semibold tabular-nums", percent < 0 ? "text-status-danger-text" : "text-status-success-text")}>
      {percent < 0 ? "▼" : "▲"} {Math.abs(percent).toFixed(1)}%
    </span>
  );
}

// A row's own small chart. Left out on a phone, where it would be too thin to read.
function MiniChart({ series, max, only }: { series: TrendSeries; max: number; only?: "cash" }) {
  return (
    <span aria-hidden="true" className="hidden h-9 items-end gap-px md:flex">
      {series.delivered.map((delivered, index) => (
        <span key={index} className="flex h-full min-w-0 flex-1 flex-col justify-end gap-px border-b border-surface-border">
          <span className={CASH} style={{ height: `${(Math.max(0, series.cash[index]) / max) * 100}%` }} />
          {only ? null : <span className={DELIVERED} style={{ height: `${(Math.max(0, delivered) / max) * 100}%` }} />}
        </span>
      ))}
    </span>
  );
}

function peak(list: TrendSeries[], only?: "cash") {
  return Math.max(1, ...list.flatMap((series) => series.delivered.map((value, index) => (only ? 0 : value) + Math.max(0, series.cash[index]))));
}

function SaleChart({ data, series }: { data: TrendData; series: TrendSeries }) {
  const max = peak([series]);
  const middle = data.days[Math.floor((data.days.length - 1) / 2)];
  return (
    <section aria-label="Sale per day" className="flex flex-col gap-3 rounded-lg border border-surface-border bg-surface p-4">
      <div className="flex gap-4 text-xs text-text-secondary">
        {[["Delivered", DELIVERED], ["Cash sale", CASH]].map(([label, color]) => (
          <span key={label} className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={cn("h-2 w-2 rounded-sm", color)} />
            {label}
          </span>
        ))}
      </div>
      <div className="flex h-48 items-stretch gap-px sm:gap-1">
        {data.days.map((date, index) => {
          const label = `${shortDate(date)}: delivered ${formatRupees(series.delivered[index])}, cash sale ${formatRupees(series.cash[index])}`;
          return (
            <Link
              key={date}
              href={`/?date=${date}`}
              prefetch={false}
              aria-label={label}
              title={label}
              className="flex min-w-0 max-w-16 flex-1 flex-col justify-end gap-px rounded-t border-b border-surface-border transition-colors hover:bg-surface-muted"
            >
              <span className={CASH} style={{ height: `${(Math.max(0, series.cash[index]) / max) * 100}%` }} />
              <span className={DELIVERED} style={{ height: `${(Math.max(0, series.delivered[index]) / max) * 100}%` }} />
            </Link>
          );
        })}
      </div>
      <div className="flex justify-between text-xs text-text-secondary">
        <span>{shortDate(data.from)}</span>
        {data.days.length > 2 ? <span>{shortDate(middle)}</span> : null}
        {data.days.length > 1 ? <span>{shortDate(data.to)}</span> : null}
      </div>
    </section>
  );
}

function ExpandableRow({ name, sub, chart, figure, change, open, onToggle, children }: { name: string; sub: string; chart: ReactNode; figure: string; change: ReactNode; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(rowClass, "transition-colors hover:bg-surface-muted md:grid-cols-[180px_minmax(0,1fr)_120px_72px_16px]", open && "bg-surface-muted")}
      >
        <span className="order-1 min-w-0">
          <span className="block truncate text-sm font-semibold text-text-primary">{name}</span>
          <span className="block text-xs text-text-secondary">{sub}</span>
        </span>
        <span className="order-3 hidden min-w-0 md:order-2 md:block">{chart}</span>
        <span className="order-2 text-right text-sm font-semibold text-text-primary md:order-3">{figure}</span>
        <span className="order-4 col-start-2 text-right md:col-start-auto">{change}</span>
        <span aria-hidden="true" className="order-5 hidden text-right text-text-secondary md:block">{open ? "−" : "+"}</span>
      </button>
      {open ? <div className="border-t border-surface-border bg-surface-muted px-4 py-3">{children}</div> : null}
    </li>
  );
}

function VehicleDetail({ vehicle, oneProduct, date }: { vehicle: VehicleTrend; oneProduct: boolean; date: string }) {
  const [showRoutes, setShowRoutes] = useState(false);
  const facts = [
    { label: "Delivered", value: formatRupees(vehicle.totals.value), tone: "text-accent" },
    { label: "Cash sale", value: formatRupees(vehicle.totals.cashValue), tone: "text-status-warning-text" },
    ...(oneProduct ? [] : [{ label: "Cash not handed in", value: formatRupees(Math.max(0, vehicle.notHandedIn)), tone: vehicle.notHandedIn >= 1 ? "text-status-danger-text" : "text-text-primary" }]),
    { label: "Shortages", value: formatRupees(vehicle.shortage), tone: vehicle.shortage >= 1 ? "text-status-danger-text" : "text-text-primary" },
    { label: "Incomplete days", value: String(vehicle.incompleteDays), tone: vehicle.incompleteDays ? "text-status-warning-text" : "text-text-primary" },
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt className="text-xs text-text-secondary">{fact.label}</dt>
              <dd className={cn("text-sm font-semibold tabular-nums", fact.tone)}>{fact.value}</dd>
            </div>
          ))}
        </dl>
        <button type="button" aria-expanded={showRoutes} onClick={() => setShowRoutes((value) => !value)} className={buttonLink}>
          {showRoutes ? "Hide its routes" : "See its routes"}
        </button>
      </div>
      {showRoutes ? (
        vehicle.routes.length ? (
          <ul className="flex flex-col gap-2 border-t border-surface-border pt-3">
            {vehicle.routes.map((route) => (
              <li key={route.routeId} className="flex items-baseline justify-between gap-3 text-sm">
                <Link href={`/daily-entry?routeId=${route.routeId}&entryDate=${date}`} prefetch={false} className="min-w-0 truncate text-text-primary underline-offset-2 hover:underline">
                  {route.label} <span className="text-xs text-text-secondary">{route.shift === "MORNING" ? "Morning" : "Evening"}</span>
                </Link>
                <span className="shrink-0 font-semibold tabular-nums text-text-primary">{formatRupees(route.value)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="border-t border-surface-border pt-3 text-sm text-text-secondary">No deliveries in these days</p>
        )
      ) : null}
    </div>
  );
}

function ProductDetail({ product }: { product: ProductTrend }) {
  const max = Math.max(1, ...product.byVehicle.map((row) => row.quantity));
  const amount = (value: number) => `${formatQuantity(value)} ${product.unit}`;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-text-secondary">
        {product.name} by vehicle: {amount(product.totals.quantity)} delivered, {amount(product.totals.cashQuantity)} cash sale
      </p>
      <ul className="flex flex-col gap-2">
        {product.byVehicle.map((row) => (
          <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm md:grid-cols-[120px_minmax(0,1fr)_220px]">
            <span className="truncate font-medium text-text-primary">{row.name}</span>
            <Bar
              className="order-3 col-span-2 md:order-none md:col-span-1"
              parts={[
                { percent: ((row.quantity - Math.max(0, row.cashQuantity)) / max) * 100, className: DELIVERED },
                { percent: (Math.max(0, row.cashQuantity) / max) * 100, className: CASH },
              ]}
            />
            <span className="text-right tabular-nums">
              <span className="font-semibold text-text-primary">{amount(row.quantity)}</span>
              <span className="text-text-secondary"> · cash {amount(row.cashQuantity)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function IncompleteDays({ data }: { data: TrendData }) {
  const [open, setOpen] = useState(false);
  if (data.incomplete.length === 0) return null;
  const names = new Map(data.vehicles.map((vehicle) => [vehicle.id, vehicle.name]));
  const link = "font-medium text-accent underline-offset-2 hover:underline";
  return (
    <section className="overflow-hidden rounded-lg border border-surface-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-status-warning-bg px-4 py-3 text-sm">
        <p className="text-text-primary">
          <span className="font-semibold">
            {data.incomplete.length} of {data.vehicleDayCount} vehicle-days are incomplete.
          </span>{" "}
          Cash sale leaves them out
        </p>
        <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={link}>
          {open ? "Hide days" : "See which days"}
        </button>
      </div>
      {open ? (
        <ul className="max-h-80 overflow-y-auto">
          {[...data.incomplete].reverse().map((day) => (
            <li key={`${day.date}-${day.vehicleId}`} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-surface-border px-4 py-2 text-sm">
              <span className="w-16 shrink-0 tabular-nums text-text-secondary">{shortDate(day.date)}</span>
              <span className="w-32 shrink-0 truncate font-medium text-text-primary">{names.get(day.vehicleId)}</span>
              {day.hasStock ? null : (
                <Link href={`/reconciliation?cycleDate=${day.date}&view=entry&step=given&vehicle=${day.vehicleId}`} prefetch={false} className={link}>
                  Add vehicle stock
                </Link>
              )}
              {day.missing.map((route) => (
                <Link key={`${route.routeId}-${route.entryDate}`} href={`/daily-entry?routeId=${route.routeId}&entryDate=${route.entryDate}`} prefetch={false} className={link}>
                  Enter {route.label}, {shortDate(route.entryDate)}
                </Link>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

type Props = { data: TrendData; error?: string; date?: string; initialProductId?: string; initialTab: TrendTab };

function TrendsContent({ data, error, date, initialProductId, initialTab }: Props) {
  const { navigate, isLoading } = useLoadingBar();
  const [selectedProduct, setSelectedProduct] = useState(initialProductId ?? "");
  const [tab, setTab] = useState<TrendTab>(initialTab);
  const [openRow, setOpenRow] = useState("");

  const product = data.products.find((entry) => entry.id === selectedProduct);
  const productId = product?.id ?? "";
  const view = summariseTrends(data, productId);
  const vehicleMax = peak(view.vehicles.map((vehicle) => vehicle.series));
  const cashMax = peak(view.vehicles.map((vehicle) => vehicle.series), "cash");
  const days = data.days.length;

  // Product and tab only re-arrange what is already loaded, so the address changes without a reload.
  const remember = (next: { productId?: string; tab?: TrendTab }) =>
    window.history.replaceState(null, "", trendsHref({ period: data.period, productId, tab, date, ...next }));
  const toggle = (id: string) => setOpenRow((current) => (current === id ? "" : id));

  return (
    <div className={cn("mx-auto flex w-full max-w-4xl flex-col gap-5 transition-opacity", isLoading && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewSwitch view="trends" date={date} />
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Period" options={PERIODS} value={data.period} onChange={(period) => navigate(trendsHref({ period, productId, tab, date }), { scroll: false })} />
          <select
            aria-label="Product"
            value={productId}
            onChange={(event) => {
              setSelectedProduct(event.target.value);
              remember({ productId: event.target.value });
            }}
            className="h-10 max-w-full rounded-lg border border-surface-border-strong bg-surface px-3 text-sm font-medium text-text-primary outline-none focus:border-accent"
          >
            <option value="">All products</option>
            {data.products.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <p className="text-sm text-status-danger-text">{error}</p>
      ) : (
        <>
          <header className="flex flex-col gap-1">
            <h2 className="text-sm text-text-secondary">
              {product ? `Sale of ${product.name}` : "Total sale"}, {shortDate(data.from)} to {shortDate(data.to)}
            </h2>
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-3xl font-semibold tabular-nums text-text-primary sm:text-4xl">{formatRupees(view.sale)}</span>
              {view.previousSale > 0 ? (
                <>
                  <Change current={view.sale} previous={view.previousSale} />
                  <span className="text-sm text-text-secondary">than the {days === 1 ? "day" : `${days} days`} before</span>
                </>
              ) : (
                <span className="text-sm text-text-secondary">Nothing earlier to compare with</span>
              )}
            </p>
            <p className="text-sm tabular-nums text-text-primary">
              <span className="font-semibold text-accent">{formatRupees(view.totals.value)}</span> delivered&nbsp; +&nbsp;{" "}
              <span className="font-semibold text-status-warning-text">{formatRupees(view.totals.cashValue)}</span> cash sale
              {product ? <span className="text-text-secondary">&nbsp; · {formatQuantity(view.totals.quantity + view.totals.cashQuantity)} {product.unit}</span> : null}
            </p>
          </header>

          <SaleChart data={data} series={view.series} />

          <Segmented
            label="Break down by"
            options={TABS}
            value={tab}
            onChange={(next) => {
              setTab(next);
              setOpenRow("");
              remember({ tab: next });
            }}
          />

          <section className="overflow-hidden rounded-lg border border-surface-border bg-surface">
            <p className="px-4 py-3 text-xs text-text-secondary">{TABS.find((entry) => entry.key === tab)!.hint}</p>
            {(tab === "products" ? view.products.length : view.vehicles.length) === 0 ? (
              <p className="border-t border-surface-border px-4 py-8 text-center text-sm text-text-secondary">No sales in these days</p>
            ) : null}
            <ul>
              {tab === "vehicles"
                ? view.vehicles.map((vehicle) => (
                    <ExpandableRow
                      key={vehicle.id}
                      name={vehicle.name}
                      sub={`${Math.round(vehicle.share)}% of total sale`}
                      chart={<MiniChart series={vehicle.series} max={vehicleMax} />}
                      figure={formatRupees(vehicle.sale)}
                      change={<Change current={vehicle.sale} previous={vehicle.previousSale} />}
                      open={openRow === vehicle.id}
                      onToggle={() => toggle(vehicle.id)}
                    >
                      <VehicleDetail vehicle={vehicle} oneProduct={Boolean(product)} date={data.to} />
                    </ExpandableRow>
                  ))
                : null}
              {tab === "products"
                ? view.products.map((entry) => (
                    <ExpandableRow
                      key={entry.id}
                      name={entry.name}
                      sub={formatRupees(entry.sale)}
                      chart={<MiniChart series={entry.series} max={peak([entry.series])} />}
                      figure={`${formatQuantity(entry.quantity)} ${entry.unit}`}
                      change={<Change current={entry.quantity} previous={entry.previousQuantity} />}
                      open={openRow === entry.id}
                      onToggle={() => toggle(entry.id)}
                    >
                      <ProductDetail product={entry} />
                    </ExpandableRow>
                  ))
                : null}
              {tab === "cash"
                ? view.vehicles.map((vehicle) => (
                    <li key={vehicle.id} className={cn(rowClass, "md:grid-cols-[180px_minmax(0,1fr)_120px_140px]")}>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-text-primary">{vehicle.name}</span>
                        <span className="block text-xs text-text-secondary">
                          {vehicle.incompleteDays} incomplete {vehicle.incompleteDays === 1 ? "day" : "days"}
                        </span>
                      </span>
                      <span className="hidden min-w-0 md:block">
                        <MiniChart series={vehicle.series} max={cashMax} only="cash" />
                      </span>
                      <span className="text-right text-sm font-semibold text-text-primary">{formatRupees(vehicle.totals.cashValue)}</span>
                      <span className="col-start-2 text-right text-xs font-semibold md:col-start-auto">
                        {product ? null : vehicle.notHandedIn >= 1 ? (
                          <span className="text-status-danger-text">{formatRupees(vehicle.notHandedIn)} pending</span>
                        ) : vehicle.completeDays === 0 ? (
                          <span className="text-text-secondary">No complete day</span>
                        ) : (
                          <span className="text-status-success-text">All in</span>
                        )}
                      </span>
                    </li>
                  ))
                : null}
            </ul>
          </section>

          <IncompleteDays data={data} />
        </>
      )}
    </div>
  );
}

export function DashboardTrends(props: Props) {
  return (
    <LoadingBarProvider>
      <TrendsContent {...props} />
    </LoadingBarProvider>
  );
}
