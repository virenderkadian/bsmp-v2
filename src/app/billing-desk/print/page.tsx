import Link from "next/link";
import { BillDocument } from "@/app/monthly-bills/bill-document";
import { PageHeader } from "@/components/admin/page-header";
import { PrintButton } from "@/components/admin/print-button";
import { buildBillPaymentQr } from "@/lib/bill-payment-qr";
import { isMonthParam, parseBillIds } from "@/lib/billing-desk";
import { getCitySettings } from "@/lib/city-settings";
import { getCurrentCityId } from "@/lib/current-city";
import { getMonthlyBillsForRoutePrint } from "@/lib/monthly-bills";
import { monthLabel } from "../ui";

const backClass =
  "inline-flex h-10 items-center justify-center rounded-lg border border-surface-border-strong bg-surface px-4 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-muted";

// Printable bills for one route and month, optionally only the bills in ?ids=
// (a selection, or the ones that did not go out on WhatsApp). Uses the same
// loader and bill document as Monthly Bills' Print All, so the paper is the
// same; the choice of bills is applied after loading.
export default async function BillingDeskPrintPage({ searchParams }: { searchParams: Promise<{ month?: string; routeId?: string; ids?: string }> }) {
  const params = await searchParams;
  const month = isMonthParam(params.month) ? params.month : "";
  const routeId = params.routeId ?? "";
  const backHref = month ? `/billing-desk?month=${month}` : "/billing-desk";

  if (!month || !routeId) {
    return (
      <>
        <PageHeader title="Print bills" subtitle="Pick a route on the Billing Desk, then print from there." actions={<Link href={backHref} className={backClass}>Back to Billing Desk</Link>} />
      </>
    );
  }

  const billIds = parseBillIds(params.ids);
  const loaded = await getMonthlyBillsForRoutePrint(routeId, month);
  const chosen = billIds.length > 0 ? new Set(billIds) : null;
  const bills = chosen ? loaded.bills.filter((bill) => chosen.has(bill.id)) : loaded.bills;

  const { billFormat } = await getCitySettings(await getCurrentCityId());
  const qrDataUrls = await Promise.all(bills.map((bill) => buildBillPaymentQr(bill)));
  const routeName = loaded.routeCode ? `${loaded.routeCode} - ${loaded.routeName}` : "Route";

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Print bills"
          subtitle={`${routeName} · ${monthLabel(month)} · ${bills.length} bill(s)${chosen ? " chosen" : ""}`}
          actions={
            <>
              <Link href={backHref} className={backClass}>
                Back to Billing Desk
              </Link>
              {bills.length > 0 ? <PrintButton label="Print all" /> : null}
            </>
          }
        />
        {loaded.error ? <p className="mt-4 rounded-lg bg-status-danger-bg px-4 py-3 text-sm text-status-danger-text">{loaded.error}</p> : null}
      </div>

      {bills.length === 0 && !loaded.error ? (
        <p className="rounded-xl border border-surface-border bg-surface p-5 text-sm text-text-secondary print:hidden">No generated bills for this route and month.</p>
      ) : (
        <div className="mt-4 space-y-4 print:mt-0 print:space-y-0">
          {bills.map((bill, index) => (
            <BillDocument key={bill.id} bill={bill} qrDataUrl={qrDataUrls[index]} format={billFormat} className={index > 0 ? "print:break-before-page" : undefined} />
          ))}
        </div>
      )}
    </>
  );
}
