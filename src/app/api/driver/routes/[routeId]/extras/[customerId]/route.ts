import { requireDriver } from "@/lib/driver-auth";
import { getDriverExtraCard } from "@/lib/driver-data";
import { driverJson, driverPreflight } from "@/lib/driver-http";

export const runtime = "nodejs";

export function OPTIONS() {
  return driverPreflight();
}

// The stop card for one customer as an extra delivery on this route:
// ?date=YYYY-MM-DD. The saved extra if there is one, otherwise a blank card.
// Saving goes through the normal lines endpoint with `extra: true`.
export async function GET(request: Request, context: { params: Promise<{ routeId: string; customerId: string }> }) {
  const driver = await requireDriver(request);
  if (!driver) {
    return driverJson({ error: "Not signed in." }, 401);
  }

  const { routeId, customerId } = await context.params;
  const date = new URL(request.url).searchParams.get("date") ?? "";

  const result = await getDriverExtraCard(driver.vehicleId, driver.cityId, routeId, date, customerId);
  if (!result.ok) {
    return driverJson({ error: result.error }, result.status);
  }
  return driverJson(result.customer);
}
