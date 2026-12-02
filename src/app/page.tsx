import { DashboardDateStepper } from "@/app/dashboard-date-stepper";
import { DashboardDay } from "@/app/dashboard-day";
import { DashboardTrends } from "@/app/dashboard-trends";
import { ViewSwitch } from "@/app/dashboard-ui";
import { formatMoney } from "@/app/format-money";
import { LoadingBarProvider } from "@/components/admin/loading-bar";
import { getCurrentUser } from "@/lib/current-user";
import { getDashboardPayload } from "@/lib/dashboard";
import { getAnalyticsPayload } from "@/lib/dashboard-analytics";
import { resolveDashboardDate, todayInIndia } from "@/lib/dashboard-date";
import { isNotificationsEnabled } from "@/lib/notifications/config";
import { isUnsettled } from "@/lib/vehicle-balance";

type Params = { view?: string; date?: string; from?: string; to?: string; vehicleId?: string; compareVehicleId?: string };

export default async function Home({ searchParams }: { searchParams?: Promise<Params> }) {
  const params = await searchParams;
  const date = params?.date ? resolveDashboardDate(params.date) : undefined;

  // Only the view on screen is loaded: the charts read months of deliveries.
  if (params?.view === "trends") {
    const analytics = await getAnalyticsPayload({
      from: params.from,
      to: params.to,
      vehicleId: params.vehicleId,
      compareVehicleId: params.compareVehicleId,
    });
    return (
      <div className="flex flex-col gap-4">
        <ViewSwitch view="trends" date={date} />
        <DashboardTrends analytics={analytics} date={date} />
      </div>
    );
  }

  const [dashboard, currentUser] = await Promise.all([getDashboardPayload({ date: params?.date }), getCurrentUser()]);
  const canRemind = isNotificationsEnabled() && (currentUser?.role === "ADMIN" || currentUser?.role === "SUPERADMIN");
  const isToday = dashboard.today === todayInIndia();
  const heading = new Date(`${dashboard.today}T00:00:00.000Z`).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  // Not settled includes not yet reconciled: nobody knows what that vehicle owes.
  const toSettle = dashboard.vehicleBalances.filter((row) => !row.reconciled || isUnsettled(row)).length;

  // The date stepper navigates through the loading bar.
  return (
    <LoadingBarProvider>
      <div className="flex flex-col gap-4">
        {dashboard.error ? <div className="text-sm text-status-danger-text">{dashboard.error}</div> : null}

        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-text-secondary">{isToday ? "Today" : "Selected day"}</p>
            <h2 className="text-xl font-semibold text-text-primary">{heading}</h2>
            {dashboard.dbConnected ? (
              <p className="mt-1 text-sm tabular-nums text-text-secondary">
                {dashboard.routesEnteredToday} of {dashboard.totalActiveRoutes} routes entered · {toSettle}{" "}
                {toSettle === 1 ? "vehicle" : "vehicles"} still to settle · {formatMoney(dashboard.paymentsCollectedToday)} collected
              </p>
            ) : null}
          </div>
          <DashboardDateStepper date={dashboard.today} todayDate={todayInIndia()} />
        </header>

        <ViewSwitch view="day" date={date} />

        {/* Without data there is nothing to report, least of all that nothing needs attention. */}
        {dashboard.dbConnected ? <DashboardDay key={dashboard.today} payload={dashboard} canRemind={canRemind} /> : null}
      </div>
    </LoadingBarProvider>
  );
}
