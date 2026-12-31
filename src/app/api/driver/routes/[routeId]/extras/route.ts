import { requireDriver } from "@/lib/driver-auth";
import { searchDriverExtraCustomers } from "@/lib/driver-data";
import { driverJson, driverPreflight } from "@/lib/driver-http";
import type { DriverExtraSearchResponse } from "@/lib/driver-api-types";

export const runtime = "nodejs";

export function OPTIONS() {
  return driverPreflight();
}

// Search any active customer in the driver's city to add as an extra delivery
// on this route: ?q=<name, code or area>&date=YYYY-MM-DD.
export async function GET(request: Request, context: { params: Promise<{ routeId: string }> }) {
  const driver = await requireDriver(request);
  if (!driver) {
    return driverJson({ error: "Not signed in." }, 401);
  }

  const { routeId } = await context.params;
  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? "";
  const query = url.searchParams.get("q") ?? "";

  const results = await searchDriverExtraCustomers(driver.vehicleId, driver.cityId, routeId, date, query);
  if (!results) {
    return driverJson({ error: "Route not found for this vehicle." }, 404);
  }

  const response: DriverExtraSearchResponse = { results };
  return driverJson(response);
}
