import type { CSSProperties, ReactNode } from "react";
import type { MonthlyBillDetail } from "@/lib/monthly-bills";
import type { ShapedText } from "@/lib/shaped-text";

// The bill as a picture, for the WhatsApp bill message with an image on top.
//
// Drawn by next/og (Satori), which understands only inline styles and flexbox: no
// tables, no Tailwind, every element with several children needs display flex. So
// this is a second drawing of the one-page bill (compact-bill-document.tsx), not a
// reuse of it. Keep the two telling the same story when either changes: same
// figures, same order. The image is always the one-page layout, whatever the
// city's printed format, because it reads best on a phone.

export const BILL_IMAGE_WIDTH = 1240;
export const BILL_IMAGE_HEIGHT = 1754; // A4 proportions

const INK = "#0f172a";
const MUTED = "#64748b";
const SOFT = "#475569";
const LINE = "#cbd5e1";
const FAINT = "#94a3b8";
const HEAD_BG = "#f1f5f9";

function money(value: string | number) {
  return `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function rate(value: string) {
  const amount = Number(value);
  return amount % 1 === 0 ? `₹${amount}` : `₹${amount.toFixed(2)}`;
}

function quantity(value: string) {
  const amount = Number(value);
  return amount === 0 ? "" : amount.toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

function monthTitle(value: Date) {
  return new Date(value).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).toUpperCase();
}

// Every distinct rate a product was delivered at this month (same rule as the printed bill).
function ratesFor(bill: MonthlyBillDetail, productId: string): string[] {
  const rates = new Set<string>();
  for (const day of bill.calendarDays) {
    const cell = day.products[productId];
    if (cell && Number(cell.quantity) > 0) rates.add(Number(cell.rate).toFixed(2));
  }
  return [...rates];
}

const row: CSSProperties = { display: "flex", flexDirection: "row" };
const column: CSSProperties = { display: "flex", flexDirection: "column" };

function Cell({ children, flex, align = "center", bold, color, background }: { children?: ReactNode; flex: number; align?: "left" | "center" | "right"; bold?: boolean; color?: string; background?: string }) {
  return (
    <div
      style={{
        display: "flex",
        flex,
        justifyContent: align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center",
        alignItems: "center",
        padding: "0 8px",
        borderRight: `1px solid ${LINE}`,
        fontWeight: bold ? 700 : 400,
        // Satori fails on a style given as undefined, so these are added only when set.
        ...(color ? { color } : {}),
        ...(background ? { background } : {}),
      }}
    >
      {children}
    </div>
  );
}

function CalendarHalf({ bill, from, to, showAmt, withTotals }: { bill: MonthlyBillDetail; from: number; to: number; showAmt: Set<string>; withTotals: boolean }) {
  const days = bill.calendarDays.filter((day) => day.day >= from && day.day <= to);
  const rowHeight = 38;
  const dayFlex = 0.8;
  const amtFlex = 1.9;

  return (
    <div style={{ ...column, flex: 1, borderTop: `1px solid ${LINE}`, borderLeft: `1px solid ${LINE}`, fontSize: 17 }}>
      <div style={{ ...row, height: rowHeight + 6, background: HEAD_BG, borderBottom: `1px solid ${LINE}`, fontWeight: 700 }}>
        <Cell flex={dayFlex} align="left" bold>
          Dt
        </Cell>
        {bill.calendarProducts.map((product) => {
          const rates = ratesFor(bill, product.id);
          return (
            <Cell key={product.id} flex={showAmt.has(product.id) ? 2.6 : 1} bold>
              <div style={{ ...column, alignItems: "center", lineHeight: 1.1 }}>
                <span>{product.shortName ?? product.name}</span>
                {rates.length === 1 ? <span style={{ fontWeight: 400, fontSize: 14, color: SOFT }}>{rate(rates[0])}</span> : null}
              </div>
            </Cell>
          );
        })}
        <Cell flex={amtFlex} bold>
          Amt
        </Cell>
      </div>

      {days.map((day) => {
        const blank = !day.hasEntry || day.skipped;
        return (
          <div key={day.day} style={{ ...row, height: rowHeight, borderBottom: `1px solid ${LINE}`, color: blank ? FAINT : INK }}>
            <Cell flex={dayFlex} align="left">
              {String(day.day)}
            </Cell>
            {bill.calendarProducts.map((product) => {
              const cell = day.products[product.id];
              const has = Number(cell?.quantity ?? 0) > 0;
              return showAmt.has(product.id) ? (
                <div key={product.id} style={{ ...row, flex: 2.6 }}>
                  <Cell flex={1}>{has ? quantity(cell.quantity) : "–"}</Cell>
                  <Cell flex={1.6} align="right">
                    {has ? money(cell.amount) : "–"}
                  </Cell>
                </div>
              ) : (
                <Cell key={product.id} flex={1}>
                  {has ? quantity(cell.quantity) : "–"}
                </Cell>
              );
            })}
            <Cell flex={amtFlex} align="right">
              {Number(day.grossAmount) > 0 ? money(day.grossAmount) : "–"}
            </Cell>
          </div>
        );
      })}

      {withTotals ? (
        <div style={{ ...row, height: rowHeight, borderBottom: `1px solid ${LINE}`, background: HEAD_BG, fontWeight: 700 }}>
          <Cell flex={dayFlex} align="left" bold>
            Tot
          </Cell>
          {bill.calendarProducts.map((product) => {
            const totals = bill.calendarTotals.products[product.id];
            return showAmt.has(product.id) ? (
              <div key={product.id} style={{ ...row, flex: 2.6 }}>
                <Cell flex={1} bold>
                  {quantity(totals?.quantity ?? "0")}
                </Cell>
                <Cell flex={1.6} align="right" bold>
                  {money(totals?.amount ?? "0")}
                </Cell>
              </div>
            ) : (
              <Cell key={product.id} flex={1} bold>
                {quantity(totals?.quantity ?? "0")}
              </Cell>
            );
          })}
          <Cell flex={amtFlex} align="right" bold>
            {money(bill.calendarTotals.grossAmount)}
          </Cell>
        </div>
      ) : null}
    </div>
  );
}

function Field({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div style={{ ...row, alignItems: "center", minHeight: 30 }}>
      <span style={{ width: 110, fontSize: 13, letterSpacing: 1.5, textTransform: "uppercase", color: MUTED }}>{label}</span>
      <span style={{ flex: 1, fontSize: big ? 22 : 18, fontWeight: 700, lineHeight: 1.2 }}>{value}</span>
    </div>
  );
}

function TotalLine({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ ...row, justifyContent: "space-between", fontSize: 19, padding: "2px 0" }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function PayLine({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div style={{ ...row, alignItems: "center", padding: "3px 0" }}>
      <span style={{ width: 130, fontSize: 14, letterSpacing: 1, textTransform: "uppercase", color: MUTED }}>{label}</span>
      <span style={{ flex: 1, fontSize: big ? 24 : 19, fontWeight: 700 }}>{value}</span>
    </div>
  );
}

// `footer` is the footer line already drawn as a picture (see src/lib/shaped-text.ts):
// Satori can't lay out Hindi itself, so the route shapes it with HarfBuzz first.
export function BillImage({ bill, qrDataUrl, footer }: { bill: MonthlyBillDetail; qrDataUrl: string | null; footer: ShapedText | null }) {
  const profile = bill.businessProfile;
  const showAmt = new Set(bill.calendarProducts.filter((product) => ratesFor(bill, product.id).length > 1).map((product) => product.id));
  const milkTotal = Number(bill.deliveryAmount) - Number(bill.otherItemsTotal);
  const address = [profile?.addressLine1, profile?.addressLine2].filter(Boolean).join(", ");
  // As on the printed bill.
  const upiId = profile?.upiId ?? null;


  return (
    <div
      style={{
        ...column,
        width: "100%",
        height: "100%",
        padding: 48,
        background: "#ffffff",
        color: INK,
        fontFamily: "Noto Sans",
        fontSize: 18,
      }}
    >
      <div style={{ ...column, alignItems: "center", borderBottom: `3px solid ${INK}`, paddingBottom: 14 }}>
        <span style={{ fontSize: 40, fontWeight: 700, textTransform: "uppercase", lineHeight: 1.1 }}>{profile?.businessName ?? "Business name not set"}</span>
        {address ? <span style={{ fontSize: 20, color: SOFT, marginTop: 4 }}>{address}</span> : null}
        <div style={{ ...row, width: "100%", justifyContent: "space-between", alignItems: "flex-end", marginTop: 12 }}>
          <div style={{ ...row, alignItems: "baseline" }}>
            <span style={{ fontSize: 14, letterSpacing: 2, textTransform: "uppercase", color: MUTED, marginRight: 10 }}>Bill for the month of</span>
            <span style={{ fontSize: 26, fontWeight: 700 }}>{monthTitle(bill.billingMonth)}</span>
          </div>
          {profile?.contactPhone ? <span style={{ fontSize: 22 }}>{`Call: ${profile.contactPhone}`}</span> : null}
        </div>
      </div>

      <div style={{ ...row, border: `1px solid ${LINE}`, borderTop: "none" }}>
        <div style={{ ...column, flex: 1, padding: "10px 14px" }}>
          <Field label="Customer" value={bill.customerName} big />
          <Field label="Code" value={bill.customerCode} />
          {bill.customerMobile ? <Field label="Mobile" value={bill.customerMobile} /> : null}
          <Field label="Stop no." value={String(bill.customerSequenceNo ?? "-")} />
        </div>
        <div style={{ ...column, flex: 1, padding: "10px 14px", borderLeft: `1px solid ${LINE}` }}>
          <Field label="Route" value={`${bill.routeCode} · ${bill.routeName}`} big />
          <Field label="Round" value={bill.routeShift === "EVENING" ? "Evening" : "Morning"} />
          {bill.customerArea ? <Field label="Area" value={bill.customerArea} /> : null}
          {bill.driverName ? <Field label="Driver" value={[bill.driverName, bill.driverPhone].filter(Boolean).join(" · ")} /> : null}
        </div>
      </div>

      <div style={{ ...row, marginTop: 16, gap: 14, alignItems: "flex-start" }}>
        <CalendarHalf bill={bill} from={1} to={16} showAmt={showAmt} withTotals={false} />
        <CalendarHalf bill={bill} from={17} to={31} showAmt={showAmt} withTotals />
      </div>

      {bill.otherItems.length > 0 ? (
        <div style={{ ...row, justifyContent: "space-between", marginTop: 10, padding: "6px 12px", border: `1px solid ${LINE}`, background: "#f8fafc", fontSize: 17 }}>
          <span style={{ flex: 1 }}>
            {`Other items: ${bill.otherItems.map((item) => `${quantity(item.quantity)} ${item.unit} ${item.shortName ?? item.name} × ${money(item.rate)}`).join("  ·  ")}`}
          </span>
          <span style={{ fontWeight: 700, marginLeft: 12 }}>{money(bill.otherItemsTotal)}</span>
        </div>
      ) : null}

      <div style={{ ...row, marginTop: 16, justifyContent: "flex-end" }}>
        <div style={{ ...column, width: 470 }}>
          <TotalLine label="Previous Balance" value={money(bill.openingBalance)} />
          <TotalLine label="Milk / Product Total (+)" value={money(milkTotal)} />
          {Number(bill.otherItemsTotal) !== 0 ? <TotalLine label="Other Items (+)" value={money(bill.otherItemsTotal)} /> : null}
          <TotalLine label="Payment Received (−)" value={money(bill.paymentAmount)} />
          <div style={{ ...row, justifyContent: "space-between", alignItems: "center", marginTop: 8, padding: "12px 16px", borderRadius: 8, background: INK, color: "#ffffff" }}>
            <span style={{ fontSize: 16, fontWeight: 700, letterSpacing: 1.5, textTransform: "uppercase" }}>Balance Amount</span>
            <span style={{ fontSize: 30, fontWeight: 700 }}>{money(bill.closingBalance)}</span>
          </div>
        </div>
      </div>

      {profile ? (
        <div style={{ ...column, marginTop: "auto" }}>
          <div style={{ ...row, alignItems: "center", gap: 24, border: `2px solid ${INK}`, padding: 18 }}>
            {qrDataUrl ? (
              <div style={{ ...column, alignItems: "center" }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- drawn by next/og, not a page */}
                <img src={qrDataUrl} width={220} height={220} alt="" style={{ border: `3px solid ${INK}` }} />
                <span style={{ fontSize: 13, letterSpacing: 1, textTransform: "uppercase", color: SOFT, marginTop: 4 }}>Scan to pay</span>
              </div>
            ) : null}
            <div style={{ ...column, flex: 1 }}>
              <span style={{ fontSize: 14, fontWeight: 700, letterSpacing: 2.5, textTransform: "uppercase", color: MUTED, marginBottom: 6 }}>How to pay</span>
              {upiId ? <PayLine label="UPI ID" value={upiId} big /> : null}
              {profile.bankName ? <PayLine label="Bank" value={profile.bankName} /> : null}
              {profile.bankAccountName ? <PayLine label="A/C Name" value={profile.bankAccountName} /> : null}
              {profile.bankAccountNumber ? <PayLine label="A/C No." value={profile.bankAccountNumber} /> : null}
              {profile.bankIfsc ? <PayLine label="IFSC" value={profile.bankIfsc} /> : null}
            </div>
          </div>
        </div>
      ) : null}

      {footer ? (
        <div style={{ display: "flex", marginTop: profile ? 10 : "auto", paddingTop: 8, borderTop: `1px dashed ${FAINT}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn by next/og, not a page */}
          <img src={footer.dataUrl} width={footer.width} height={footer.height} alt="" />
        </div>
      ) : null}
    </div>
  );
}
