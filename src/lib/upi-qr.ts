import QRCode from "qrcode";

// A UPI payment QR.
//
// Two optional parts, both there to make an incoming payment identifiable:
//
//   am  the amount, so the payer isn't typing a figure off a printed page.
//       It is a REQUEST, not a lock — apps differ on whether the payer may
//       edit it — so it removes typos rather than guaranteeing exactness.
//   tn  a note carrying the customer's code and the month, so a credit in
//       the bank statement says who it came from and what it settles.
//
// Whether a payee's statement shows `tn` depends on the bank, so it is a help
// rather than something to rely on. A per-vehicle payee id is the dependable
// grouping; this is the precise one.
//
// Separated from the encoding so it can be asserted directly. Testing the PNG
// would only prove the QR library works; the payload is the part that decides
// what a customer's phone actually offers to pay.
export function buildUpiUri(
  upiId: string,
  payeeName: string,
  options?: { amount?: number | string; note?: string },
): string {
  // The id's "@" is left as it is: some UPI apps don't decode "%40" in `pa` and reject
  // the payment as an invalid UPI ID. Spaces a pasted id may carry are removed.
  const parts = [
    `pa=${encodeURIComponent(upiId.replace(/\s+/g, "")).replace(/%40/g, "@")}`,
    `pn=${encodeURIComponent(payeeName)}`,
  ];

  // A customer in credit has a negative closing balance, and a zero or negative
  // `am` is not a valid request — those bills get a plain QR instead of a
  // broken one.
  const amount = Number(options?.amount ?? 0);

  if (Number.isFinite(amount) && amount > 0) {
    parts.push(`am=${amount.toFixed(2)}`);
  }

  if (options?.note) {
    // Notes are truncated by some apps, so the identifying part goes first.
    parts.push(`tn=${encodeURIComponent(options.note.slice(0, 40))}`);
  }

  parts.push("cu=INR");

  return `upi://pay?${parts.join("&")}`;
}

// The same payment, opened in one named app. A plain upi:// link goes to whichever
// app the phone has set as its default for UPI, which is often WhatsApp; these open
// the app the customer chooses. The schemes are the apps' own and work on Android;
// on an iPhone an app that isn't installed simply does nothing.
export function upiAppLinks(uri: string): Array<{ app: string; href: string }> {
  const query = uri.slice(uri.indexOf("?") + 1);
  return [
    { app: "Google Pay", href: `tez://upi/pay?${query}` },
    { app: "PhonePe", href: `phonepe://pay?${query}` },
    { app: "Paytm", href: `paytmmp://pay?${query}` },
    { app: "Other UPI app", href: uri },
  ];
}

export async function generateUpiQrDataUrl(
  upiId: string,
  payeeName: string,
  options?: { amount?: number | string; note?: string; width?: number },
): Promise<string> {
  // 160px suits paper; the WhatsApp bill picture asks for more so the code stays sharp.
  return QRCode.toDataURL(buildUpiUri(upiId, payeeName, options), { margin: 1, width: options?.width ?? 160 });
}
