import { ComparisonChart, ProductContributionCharts, TrendChart } from "@/app/dashboard-charts";
import type { AnalyticsPayload } from "@/lib/dashboard-analytics";

// The longer view: a date range, one vehicle against another, and who carries each product.
export function DashboardTrends({ analytics, date }: { analytics: AnalyticsPayload; date?: string }) {
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-lg border border-surface-border bg-surface p-4 shadow-sm">
        <h2 className="text-base font-semibold text-text-primary">Analytics range</h2>
        <form action="/" className="mt-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="view" value="trends" />
          {date ? <input type="hidden" name="date" value={date} /> : null}
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs font-medium text-text-secondary">From</span>
            <input
              name="from"
              type="date"
              defaultValue={analytics.from}
              className="h-8 rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition focus:border-accent"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs font-medium text-text-secondary">To</span>
            <input
              name="to"
              type="date"
              defaultValue={analytics.to}
              className="h-8 rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition focus:border-accent"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs font-medium text-text-secondary">Vehicle</span>
            <select
              name="vehicleId"
              defaultValue={analytics.selectedVehicleId}
              className="h-8 w-44 rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition focus:border-accent"
            >
              {analytics.vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs font-medium text-text-secondary">Compare with</span>
            <select
              name="compareVehicleId"
              defaultValue={analytics.compareVehicleId}
              className="h-8 w-44 rounded-md border border-surface-border-strong bg-surface px-3 text-sm text-text-primary outline-none transition focus:border-accent"
            >
              {analytics.vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="h-8 rounded-md border border-surface-border-strong bg-surface px-4 text-sm font-medium text-text-secondary transition hover:bg-surface-muted"
          >
            Apply
          </button>
        </form>
      </section>

      {analytics.error ? <div className="text-sm text-status-danger-text">{analytics.error}</div> : null}

      <TrendChart trend={analytics.trend} />
      <ComparisonChart trend={analytics.trend} comparison={analytics.comparison} />
      <ProductContributionCharts productContribution={analytics.productContribution} />
    </div>
  );
}
