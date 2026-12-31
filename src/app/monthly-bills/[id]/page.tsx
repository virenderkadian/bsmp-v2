import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoDownloadBillPdf } from "@/app/monthly-bills/[id]/auto-download-bill-pdf";
import { PageHeader } from "@/components/admin/page-header";
import { PrintButton } from "@/components/admin/print-button";
import { DownloadBillPdfButton } from "@/components/admin/download-bill-pdf-button";
import { StatusBadge } from "@/components/admin/status-badge";
import { getMonthlyBillDetail } from "@/lib/monthly-bills";
import { buildBillPaymentQr } from "@/lib/bill-payment-qr";
import { getCitySettings } from "@/lib/city-settings";
import { getCurrentCityId } from "@/lib/current-city";
import { BillDocument } from "@/app/monthly-bills/bill-document";
import { BillWhatsAppPanel } from "@/app/monthly-bills/[id]/bill-whatsapp-panel";
import { getCurrentUser } from "@/lib/current-user";
import { isNotificationsEnabled } from "@/lib/notifications/config";
import { getBillMessageHistory } from "@/lib/notifications/outbox";

function billPdfFilename(customerCode: string, billingMonth: Date) {
  const month = new Date(billingMonth).toLocaleDateString("en-IN", { month: "short", year: "numeric" }).replace(" ", "-");
  return `${customerCode}-${month}.pdf`;
}

function billStatusTone(status: string) {
  if (status === "LOCKED") {
    return "success" as const;
  }

  if (status === "CANCELLED") {
    return "danger" as const;
  }

  if (status === "GENERATED") {
    return "info" as const;
  }

  return "warning" as const;
}

export default async function MonthlyBillDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ download?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const shouldAutoDownload = sp?.download === "1";
  const payload = await getMonthlyBillDetail(id);
  const { billFormat } = await getCitySettings(await getCurrentCityId());

  if (payload.dbConnected && !payload.bill) {
    notFound();
  }

  if (!payload.bill) {
    return (
      <>
        <PageHeader
          title="Monthly Bill"
          subtitle="Unable to load this customer bill right now."
          actions={
            <Link
              href="/monthly-bills"
              className="inline-flex h-10 items-center justify-center rounded-lg border border-surface-border-strong bg-surface px-4 text-sm font-medium text-text-secondary transition hover:bg-surface-muted"
            >
              Back to bills
            </Link>
          }
        />
        <section className="rounded-xl border border-rose-200 bg-surface p-5 text-sm text-rose-700 shadow-sm">
          {payload.error ?? "Monthly bill detail could not be loaded."}
        </section>
      </>
    );
  }

  const bill = payload.bill;
  // Built for this bill: carries the amount owed and the customer code.
  const qrDataUrl = await buildBillPaymentQr(bill);
  // Only admins send customer messages, so only they pay for this extra read.
  const currentUser = await getCurrentUser();
  const canSend = (currentUser?.role === "ADMIN" || currentUser?.role === "SUPERADMIN") && isNotificationsEnabled();
  const whatsappHistory = canSend ? await getBillMessageHistory(await getCurrentCityId(), bill.id) : null;
  const pdfFilename = billPdfFilename(bill.customerCode, bill.billingMonth);

  return (
    <>
      <AutoDownloadBillPdf shouldDownload={shouldAutoDownload} filename={pdfFilename} />
      <div className="print:hidden">
        <PageHeader
          title={`${bill.customerName} Bill`}
          subtitle={`${bill.routeCode} - ${bill.routeName}, billed month with day-wise delivery detail.`}
          actions={
            <>
              <Link
                href="/monthly-bills"
                className="inline-flex h-10 items-center justify-center rounded-lg border border-surface-border-strong bg-surface px-4 text-sm font-medium text-text-secondary transition hover:bg-surface-muted"
              >
                Back to bills
              </Link>
              <DownloadBillPdfButton filename={pdfFilename} />
              <PrintButton label="Print bill" />
            </>
          }
        />

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <StatusBadge tone={billStatusTone(bill.status)}>{bill.status}</StatusBadge>
          {bill.customerMobile ? (
            <span className="text-sm text-text-secondary">{bill.customerMobile}</span>
          ) : null}
        </div>

        {whatsappHistory ? <BillWhatsAppPanel billId={bill.id} history={whatsappHistory} /> : null}
      </div>

      <div className="mt-4 print:mt-0">
        <BillDocument bill={bill} qrDataUrl={qrDataUrl} format={billFormat} />
      </div>
    </>
  );
}
