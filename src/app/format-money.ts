export function formatMoney(value: string | number) {
  const amount = Number(value);
  return `${amount < 0 ? "−" : ""}₹${Math.abs(amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Whole rupees, for totals over weeks where paise are noise.
export function formatRupees(value: number) {
  const amount = Math.round(value);
  return `${amount < 0 ? "−" : ""}₹${Math.abs(amount).toLocaleString("en-IN")}`;
}
