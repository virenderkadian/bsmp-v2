import { canGetBills, isReachable, isWrongNumber, type ViewCustomer } from "@/app/whatsapp/consent-view";

// The Consent tab's filters. Blank means "no filter".
export type ConsentFilters = {
  routeId: string;
  vehicleId: string;
  shift: "" | "MORNING" | "EVENING";
  number: "" | "usable" | "missing" | "wrong" | "shared";
  bills: "" | "on" | "off";
  delivery: "" | "on" | "off";
  payment: "" | "on" | "off";
};

export const NO_FILTERS: ConsentFilters = { routeId: "", vehicleId: "", shift: "", number: "", bills: "", delivery: "", payment: "" };

// What each choice is called, in the panel and on its chip.
export const FILTER_CHOICES = {
  shift: { label: "Shift", all: "Both shifts", options: [["MORNING", "Morning"], ["EVENING", "Evening"]] },
  number: {
    label: "Mobile number",
    all: "Any",
    options: [["usable", "Usable"], ["missing", "No usable number"], ["wrong", "Typed wrong"], ["shared", "Shared with another customer"]],
  },
  bills: { label: "Bills and reminders", all: "Any", options: [["on", "On"], ["off", "Off"]] },
  delivery: { label: "Delivery updates", all: "Any", options: [["on", "On"], ["off", "Off"]] },
  payment: { label: "Payment updates", all: "Any", options: [["on", "On"], ["off", "Off"]] },
} as const;

const matches = (choice: "" | "on" | "off", on: boolean) => choice === "" || (choice === "on") === on;

// `sharedIds` is worked out over the whole city, so a number stays "shared" even when the
// other customer using it is filtered out.
export function applyFilters<T extends ViewCustomer>(customers: T[], filters: ConsentFilters, sharedIds: Set<string>): T[] {
  return customers.filter((customer) => {
    if (filters.routeId && customer.routeId !== filters.routeId) return false;
    if (filters.vehicleId && customer.vehicleId !== filters.vehicleId) return false;
    if (filters.shift && customer.shift !== filters.shift) return false;
    if (filters.number === "usable" && !isReachable(customer)) return false;
    if (filters.number === "missing" && isReachable(customer)) return false;
    if (filters.number === "wrong" && !isWrongNumber(customer)) return false;
    if (filters.number === "shared" && !sharedIds.has(customer.id)) return false;
    const bills = canGetBills(customer);
    return (
      matches(filters.bills, bills) &&
      matches(filters.delivery, bills && Boolean(customer.deliveryOptedInAt)) &&
      matches(filters.payment, bills && Boolean(customer.paymentOptedInAt))
    );
  });
}

export const activeFilterKeys = (filters: ConsentFilters) =>
  (Object.keys(filters) as Array<keyof ConsentFilters>).filter((key) => filters[key] !== "");
