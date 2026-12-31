// The one rule for "what does this customer still owe, and on which route?".
// The driver app's dues screens and the web monthly-bill summary both read it,
// so the two can never disagree.
//
// A bill's closingBalance already contains every earlier month's balance (the
// next bill opens with the previous closing), so a customer's debt is their
// LATEST issued bill — never the sum of several. Adding the bills up counted the
// same rupees twice, and counted a month that was paid off later as still owed.
//
// Only a GENERATED bill is collectable. A LOCKED bill is closed; whatever it
// left unpaid carries into the next bill's opening balance and is collected
// there. A DRAFT or CANCELLED bill was never issued to the customer.

export type IssuedBill = {
  billId: string;
  customerId: string;
  routeId: string;
  month: string; // YYYY-MM
  status: "GENERATED" | "LOCKED";
  paymentAmount: number; // payments the bill already accounts for
  closingBalance: number;
  // False when the customer is on no route's sequence in the current month or
  // any month after this bill: they have stopped taking milk, so no later bill
  // will ever carry this balance forward. Absent is treated as still on a route.
  onLaterRoute?: boolean;
};

// Verified money received for the customer, all time, and the part of it that
// is frozen into LOCKED bills (see bill-ledger.ts for the model).
export type CustomerPayments = { totalVerified: number; lockedPaid: number };

const cents = (value: number) => Math.round(value * 100) / 100;

// The customer's latest issued bill, by month.
export function latestIssuedBills(bills: IssuedBill[]): Map<string, IssuedBill> {
  const latest = new Map<string, IssuedBill>();
  for (const bill of bills) {
    const current = latest.get(bill.customerId);
    if (!current || bill.month > current.month) {
      latest.set(bill.customerId, bill);
    }
  }
  return latest;
}

// What is still owed on a GENERATED bill: its closing balance, less money
// verified since it was generated that it doesn't already include.
//
// A LOCKED bill's own payments are already inside `lockedPaid`, so everything
// left in the open ledger came after it; a GENERATED bill's payments are still
// in the open ledger, so what it already accounts for is taken off first.
export function outstandingOnBill(bill: IssuedBill, payments: CustomerPayments | undefined): number {
  const receivedAgainstOpenBill = Math.max(0, (payments?.totalVerified ?? 0) - (payments?.lockedPaid ?? 0));
  const alreadyInBill = bill.status === "LOCKED" ? 0 : bill.paymentAmount;
  const since = Math.max(0, receivedAgainstOpenBill - alreadyInBill);
  return cents(bill.closingBalance - since);
}

// offRoute: the customer is on no route now (see IssuedBill.onLaterRoute).
export type CustomerDue = { bill: IssuedBill; outstanding: number; offRoute?: boolean };

// The bill to collect against for a customer who is on NO route now, or null.
//
// Normally a LOCKED bill is closed and its unpaid balance is collected on the
// next bill. A customer who has left every route never gets a next bill, so
// their LOCKED balance would sit unseen: here it counts as owed, at the same
// amount the customer profile shows (closing balance less verified money
// received since the lock). Showing a LOCKED bill's raw figure instead is what
// led to the September 2026 double collection.
export function offRouteDue(bill: IssuedBill, payments: CustomerPayments | undefined): CustomerDue | null {
  if (bill.onLaterRoute !== false) return null;
  const outstanding = outstandingOnBill(bill, payments);
  return outstanding > 0 ? { bill, outstanding, offRoute: true } : null;
}

// customersOwing, plus customers on no route whose latest bill is LOCKED but
// still owes. For the dashboard and the driver dues screen. Each entry says
// whether the customer is off every route.
export function customersOwingIncludingOffRoute(
  bills: IssuedBill[],
  payments: Map<string, CustomerPayments>,
): Map<string, CustomerDue> {
  const owing = customersOwing(bills, payments);
  for (const [customerId, bill] of latestIssuedBills(bills)) {
    const current = owing.get(customerId);
    if (current) {
      if (bill.onLaterRoute === false) current.offRoute = true;
      continue;
    }
    const due = offRouteDue(bill, payments.get(customerId));
    if (due) owing.set(customerId, due);
  }
  return owing;
}

// Only the customers on no route who still owe, LOCKED or GENERATED: the office
// "Not on any route" list.
export function offRouteCustomersOwing(
  bills: IssuedBill[],
  payments: Map<string, CustomerPayments>,
): Map<string, CustomerDue> {
  const owing = new Map<string, CustomerDue>();
  for (const [customerId, due] of customersOwingIncludingOffRoute(bills, payments)) {
    if (due.offRoute) owing.set(customerId, due);
  }
  return owing;
}

// Customers who owe on their latest bill. `payments` is keyed by customer.
export function customersOwing(bills: IssuedBill[], payments: Map<string, CustomerPayments>): Map<string, CustomerDue> {
  const owing = new Map<string, CustomerDue>();
  for (const [customerId, bill] of latestIssuedBills(bills)) {
    if (bill.status !== "GENERATED") {
      continue;
    }
    const outstanding = outstandingOnBill(bill, payments.get(customerId));
    if (outstanding > 0) {
      owing.set(customerId, { bill, outstanding });
    }
  }
  return owing;
}

// Any bill, for working out a customer's balance right now.
export type BalanceBill = {
  month: string; // YYYY-MM
  status: "DRAFT" | "GENERATED" | "LOCKED" | "CANCELLED";
  paymentAmount: number;
  closingBalance: number;
};

// What the customer owes right now (the customer profile's "Outstanding").
//
// The same rule as outstandingOnBill, applied to their latest bill that wasn't
// cancelled. A DRAFT bill is a generated bill that was reverted: it still holds
// the payments it was generated with, so it is treated like GENERATED (its
// paymentAmount is already inside its closing balance and must not be taken off
// twice). With no bill yet, it is the customer's own opening balance less
// everything received.
//
// Negative means the customer has paid in advance.
export function currentBalance(bills: BalanceBill[], payments: CustomerPayments | undefined, staticOpening: number): number {
  let latest: BalanceBill | undefined;
  for (const bill of bills) {
    if (bill.status === "CANCELLED") continue;
    if (!latest || bill.month > latest.month) latest = bill;
  }

  if (!latest) {
    const received = Math.max(0, (payments?.totalVerified ?? 0) - (payments?.lockedPaid ?? 0));
    return cents(staticOpening - received);
  }

  return outstandingOnBill(
    {
      billId: "",
      customerId: "",
      routeId: "",
      month: latest.month,
      status: latest.status === "LOCKED" ? "LOCKED" : "GENERATED",
      paymentAmount: latest.paymentAmount,
      closingBalance: latest.closingBalance,
    },
    payments,
  );
}
