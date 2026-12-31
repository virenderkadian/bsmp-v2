"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { updateMonthlyBillStatus } from "@/app/monthly-bills/actions";
import { getCurrentCityId } from "@/lib/current-city";
import { getCurrentUser } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";

const schema = z.object({
  billId: z.string().uuid("Bill is required."),
  status: z.enum(["GENERATED", "LOCKED"]),
});

export type OffRouteStatusResult = { ok: true; message: string } | { ok: false; message: string };

// Lock or re-open the last bill of a customer who is on no route any more.
// Changing a bill's status settles money, so it is for ADMIN and SUPERADMIN
// only, checked here and not just by hiding the buttons. Only the customer's
// latest issued bill can be changed from this list: an older bill's balance is
// already carried inside the latest one.
export async function setOffRouteBillStatus(input: { billId: string; status: "GENERATED" | "LOCKED" }): Promise<OffRouteStatusResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid request." };

  const user = await getCurrentUser();
  if (user?.role !== "ADMIN" && user?.role !== "SUPERADMIN") {
    return { ok: false, message: "Only an admin can change a bill's status." };
  }

  const cityId = await getCurrentCityId();
  const bill = await prisma.monthlyBill.findFirst({
    where: { id: parsed.data.billId, customer: { cityId } },
    select: { id: true, customerId: true, billingMonth: true, status: true },
  });
  if (!bill) return { ok: false, message: "Bill not found in this city." };
  if (bill.status !== "GENERATED" && bill.status !== "LOCKED") {
    return { ok: false, message: "Only a Generated or Locked bill can be changed here." };
  }
  if (bill.status === parsed.data.status) {
    return { ok: false, message: `This bill is already ${parsed.data.status === "LOCKED" ? "locked" : "generated"}.` };
  }
  const later = await prisma.monthlyBill.findFirst({
    where: { customerId: bill.customerId, billingMonth: { gt: bill.billingMonth }, status: { in: ["GENERATED", "LOCKED"] } },
    select: { id: true },
  });
  if (later) return { ok: false, message: "This customer has a later bill. Change that one instead." };

  // The same status change as the Monthly Bills screen: it re-settles the
  // collected amount and writes the audit entry.
  const form = new FormData();
  form.set("id", bill.id);
  form.set("status", parsed.data.status);
  const result = await updateMonthlyBillStatus(undefined, form);
  revalidatePath("/monthly-bills/off-route");
  revalidatePath("/");
  if (result.status === "error") return { ok: false, message: result.message ?? "Could not change the bill." };
  return { ok: true, message: parsed.data.status === "LOCKED" ? "Bill locked." : "Bill changed to Generated." };
}
