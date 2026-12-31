import { OffRouteDuesScreen } from "@/app/monthly-bills/off-route/off-route-screen";
import { getCurrentCityId } from "@/lib/current-city";
import { getCurrentUser } from "@/lib/current-user";
import { getOffRouteDues } from "@/lib/off-route-dues";

export default async function OffRouteDuesPage() {
  const cityId = await getCurrentCityId();
  const [dues, user] = await Promise.all([getOffRouteDues(cityId), getCurrentUser()]);
  const canChangeStatus = user?.role === "ADMIN" || user?.role === "SUPERADMIN";
  return <OffRouteDuesScreen rows={dues.rows} total={dues.total} canChangeStatus={canChangeStatus} />;
}
