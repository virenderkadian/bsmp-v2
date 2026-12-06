import { cookies } from "next/headers";
import { ClassicReconciliationPage } from "@/app/reconciliation/classic/classic-page";
import { ReconciliationTabs, type ReconciliationTab } from "@/app/reconciliation/reconciliation-tabs";
import { getCitySettings } from "@/lib/city-settings";
import { getCurrentCityId } from "@/lib/current-city";
import { RECON_V2_COOKIE } from "@/lib/feature-flags";
import { getReconciliationPayload, getStockRangePayload, getVehicleCashReportPayload } from "@/lib/reconciliation";

export default async function ReconciliationPage({
  searchParams,
}: {
  searchParams?: Promise<{
    tab?: string;
    cycleDate?: string;
    vehicleId?: string;
    from?: string;
    to?: string;
    pay?: string;
    view?: string;
    step?: string;
    mode?: string;
    vehicle?: string;
  }>;
}) {
  // The upgraded screen is opt-in, from Settings > Appearance, per browser.
  if ((await cookies()).get(RECON_V2_COOKIE)?.value !== "1") return ClassicReconciliationPage({ searchParams });

  const params = await searchParams;
  const tab: ReconciliationTab = params?.tab === "cash-report" ? "cash-report" : "cycle";
  const view = tab === "cycle" ? params?.view : undefined;

  // Only the view on screen is loaded. The cash report scans a month of deliveries, and the day
  // — the one used every day — should not wait for a query it never renders.
  const reconciliation = tab === "cycle" && view !== "missed" ? await getReconciliationPayload({ cycleDate: params?.cycleDate }) : null;
  const stockRange = view === "missed" ? await getStockRangePayload({ vehicleId: params?.vehicleId, from: params?.from, to: params?.to }) : null;
  const cashReport =
    tab === "cash-report"
      ? await getVehicleCashReportPayload({ vehicleId: params?.vehicleId, from: params?.from, to: params?.to })
      : null;
  const { reconciliationShareTemplate, reconciliationWholeDayShareTemplate } = await getCitySettings(await getCurrentCityId());
  const entry =
    view === "entry"
      ? {
          step: params?.step === "returned" ? ("returned" as const) : ("given" as const),
          mode: params?.mode === "fast" ? ("fast" as const) : ("sheet" as const),
          vehicleId: params?.vehicle,
        }
      : null;

  return (
    <div className="space-y-5">
      <ReconciliationTabs
        tab={tab}
        reconciliation={reconciliation}
        cashReport={cashReport}
        stockRange={stockRange}
        entry={entry}
        shareTemplate={reconciliationShareTemplate}
        payVehicleId={params?.pay}
        wholeDayShareTemplate={reconciliationWholeDayShareTemplate}
      />
    </div>
  );
}
