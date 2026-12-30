// Hosts customers are sent to for their bill. They serve the bill page (/b/<token>) and
// nothing else: no login screen, no office pages, no APIs, so the office app's address
// is never shown to a customer. The office app stays on its own host (atmv2.bsmp.in).
// Bill links sent before this existed point at the office host and keep working there.
const BILL_HOSTS = ["bill.bsmp.in"];

export function isBillHost(host: string | null): boolean {
  return host !== null && BILL_HOSTS.includes(host.split(":")[0].trim().toLowerCase());
}
