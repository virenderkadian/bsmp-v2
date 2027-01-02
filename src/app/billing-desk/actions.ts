"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { updateMonthlyBillStatus } from "@/app/monthly-bills/actions";
import { billsToChange, type DeskBillStatus } from "@/lib/billing-desk";
import { getBillCard, type BillCard } from "@/lib/billing-desk-data";
import { getCurrentCityId } from "@/lib/current-city";
import { getCurrentUser } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";

const STATUS_LABEL: Record<DeskBillStatus, string> = { DRAFT: "Draft", GENERATED: "Generated", LOCKED: "Locked" };

const statusSchema = z.object({
  billIds: z.array(z.string().uuid()).min(1, "Pick at least one bill.").max(1000),
  status: z.enum(["DRAFT", "GENERATED", "LOCKED"]),
});

export type DeskActionResult = { ok: boolean; message: string };

// Change the status of one bill or a selection. Money-affecting, so ADMIN and
// SUPERADMIN only, checked here and not just by hiding the controls. Each bill
// goes through updateMonthlyBillStatus, the same path as the bill page, so the
// received amount is re-settled and the audit entry written exactly as there.
export async function setBillsStatus(input: { billIds: string[]; status: DeskBillStatus }): Promise<DeskActionResult> {
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid request." };

  const user = await getCurrentUser();
  if (user?.role !== "ADMIN" && user?.role !== "SUPERADMIN") {
    return { ok: false, message: "Only an admin can change a bill's status." };
  }

  const cityId = await getCurrentCityId();
  const bills = await prisma.monthlyBill.findMany({
    where: { id: { in: parsed.data.billIds }, customer: { cityId }, status: { in: ["DRAFT", "GENERATED", "LOCKED"] } },
    select: { id: true, status: true },
  });
  if (bills.length === 0) return { ok: false, message: "No bills found in this city." };

  const plan = billsToChange(
    bills.map((bill) => ({ id: bill.id, status: bill.status as DeskBillStatus })),
    parsed.data.status,
    parsed.data.billIds.length > 1,
  );

  let changed = 0;
  const failures: string[] = [];
  for (const id of plan.change) {
    const form = new FormData();
    form.set("id", id);
    form.set("status", parsed.data.status);
    const result = await updateMonthlyBillStatus(undefined, form);
    if (result.status === "error") failures.push(result.message ?? "Could not change a bill.");
    else changed += 1;
  }

  revalidatePath("/billing-desk");
  revalidatePath("/monthly-bills");

  const label = STATUS_LABEL[parsed.data.status];
  const parts = [`${changed} bill${changed === 1 ? "" : "s"} changed to ${label}.`];
  if (plan.skippedLocked > 0) parts.push(`${plan.skippedLocked} locked left as they are; reopen a locked bill on its own.`);
  if (plan.unchanged > 0) parts.push(`${plan.unchanged} already ${label}.`);
  if (failures.length > 0) parts.push(`${failures.length} failed: ${failures[0]}`);
  return { ok: failures.length === 0 && changed > 0, message: parts.join(" ") };
}

export async function loadBillCard(billId: string): Promise<BillCard | null> {
  if (!z.string().uuid().safeParse(billId).success) return null;
  const cityId = await getCurrentCityId();
  return getBillCard(cityId, billId);
}
