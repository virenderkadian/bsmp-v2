import { getCurrentCityId } from "@/lib/current-city";
import { getCurrentUser } from "@/lib/current-user";
import { deskMonth, getBillingDesk } from "@/lib/billing-desk-data";
import { getOffRouteDues } from "@/lib/off-route-dues";
import { BillingDeskScreen } from "./billing-desk-screen";

// Billing Desk: one month's bills route by route, built only on stored fields,
// with printing, status changes and payments in one place. Runs beside the
// Monthly Bills screen while it is tried out.
export default async function BillingDeskPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const params = await searchParams;
  const month = deskMonth(params.month);
  const cityId = await getCurrentCityId();
  const [desk, offRoute, user] = await Promise.all([getBillingDesk(cityId, month), getOffRouteDues(cityId), getCurrentUser()]);
  const isAdmin = user?.role === "ADMIN" || user?.role === "SUPERADMIN";
  return <BillingDeskScreen desk={desk} offRoute={offRoute} isAdmin={isAdmin} />;
}
