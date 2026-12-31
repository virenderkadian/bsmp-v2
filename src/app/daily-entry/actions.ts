"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentCityId } from "@/lib/current-city";
import { logAudit } from "@/lib/audit";
import { deliverySignature } from "@/lib/daily-entry-diff";
import { ABSENT_SIGNATURE, checkFrozenBillGuard, updateRecentOrderCache } from "@/lib/daily-entry-guard";
import { removeExtraLine, saveExtraLine, searchExtraCustomers, type ExtraSearchResult } from "@/lib/extra-deliveries";

export type DailyEntryActionState = {
  status: "idle" | "success" | "error";
  message?: string;
  // Set when the save was refused purely because this route+month already has
  // Generated/Locked bills. The screen uses it to offer a one-click revert of
  // those bills to Draft (revertMonthBillsToDraft) instead of a dead end.
  blockedByBill?: boolean;
  // Set when the save was refused because at least one quantity still looks
  // unusual for that customer and hasn't been confirmed. The screen shows the
  // confirm checkbox and resubmits; see the "unusual quantities" check below.
  needsUnusualConfirm?: boolean;
};

const idleState: DailyEntryActionState = { status: "idle" };

const revertSchema = z.object({
  routeId: z.string().trim().min(1, "Route is required."),
  entryDate: z.string().trim().min(1, "Date is required."),
});

const productLineSchema = z.object({
  productId: z.string().trim().min(1),
  quantity: z.coerce.number().min(0, "Quantity cannot be negative."),
  rateSnapshot: z.coerce.number().min(0, "Rate cannot be negative."),
});

const lineSchema = z.object({
  customerId: z.string().trim().min(1),
  sequenceNo: z.coerce.number().int().positive(),
  skipped: z.boolean(),
  remarks: z.string(),
  products: z.array(productLineSchema),
});

const entrySchema = z.object({
  routeId: z.string().trim().min(1, "Route is required."),
  entryDate: z.string().trim().min(1, "Entry date is required."),
  notes: z.string(),
  lines: z.array(lineSchema).min(1, "At least one customer line is required."),
});

function getKnownErrorMessage(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return "An entry already exists for that route and date.";
  }

  return error instanceof Error ? error.message : "Something went wrong.";
}

export async function saveDailyEntry(
  _prevState: DailyEntryActionState = idleState,
  formData: FormData,
): Promise<DailyEntryActionState> {
  void _prevState;

  try {
    const routeId = String(formData.get("routeId") ?? "");
    const entryDate = String(formData.get("entryDate") ?? "");
    const notes = String(formData.get("notes") ?? "");

    const customerIds = formData.getAll("customerId").map(String);
    const sequenceNos = formData.getAll("sequenceNo").map(String);
    const skippedValues = new Set(formData.getAll("skipped").map(String));
    const remarksValues = formData.getAll("remarks").map(String);
    const productIds = formData.getAll("productId").map(String);
    const productCustomerIds = formData.getAll("productCustomerId").map(String);
    const quantities = formData.getAll("quantity").map(String);
    const rates = formData.getAll("rateSnapshot").map(String);

    const productsByCustomer = new Map<
      string,
      Array<{ productId: string; quantity: string; rateSnapshot: string }>
    >();

    productIds.forEach((productId, index) => {
      const customerId = productCustomerIds[index];
      const current = productsByCustomer.get(customerId) ?? [];
      current.push({
        productId,
        quantity: quantities[index] ?? "0",
        rateSnapshot: rates[index] ?? "0",
      });
      productsByCustomer.set(customerId, current);
    });

    const parsed = entrySchema.safeParse({
      routeId,
      entryDate,
      notes,
      lines: customerIds.map((customerId, index) => ({
        customerId,
        sequenceNo: sequenceNos[index],
        skipped: skippedValues.has(customerId),
        remarks: remarksValues[index] ?? "",
        products: productsByCustomer.get(customerId) ?? [],
      })),
    });

    if (!parsed.success) {
      return { status: "error", message: parsed.error.issues[0]?.message };
    }

    // Whether any quantity is unusual is computed entirely client-side (the
    // screen already has each customer's recent history and band, and
    // re-deriving that here would mean a second copy of the same DB query
    // this page's own load just ran). Trusting the client is the right
    // tradeoff for an advisory nudge — confirms rather than blocks, and the
    // worst a stale/bypassed report costs is a skipped prompt, not a wrong
    // save; nothing about what gets written depends on it.
    const hasUnusualQuantities = String(formData.get("hasUnusualQuantities") ?? "") === "true";
    const confirmUnusualQuantities = String(formData.get("confirmUnusualQuantities") ?? "") === "true";

    if (hasUnusualQuantities && !confirmUnusualQuantities) {
      return {
        status: "error",
        needsUnusualConfirm: true,
        message: "Some quantities on this route still look unusual for those customers.",
      };
    }

    // Daily entry is destructive on save (deletes and rebuilds every submitted
    // customer's line for this route+date), but a bill generated from this month's entries is a
    // frozen snapshot with no link back to the source rows — if a resave
    // changed what was delivered, the bill's totals would stay while the trail
    // beneath them silently shifted. So we guard, but per-customer: block only
    // when a customer whose bill is already Generated/Locked would ACTUALLY
    // have their delivery change. Untouched frozen customers get rewritten to
    // identical values (a no-op for their bill) and pass straight through, so
    // correcting one customer no longer forces reverting the whole route.
    const entryDateValue = new Date(parsed.data.entryDate);
    const billingMonthStart = new Date(
      Date.UTC(entryDateValue.getUTCFullYear(), entryDateValue.getUTCMonth(), 1),
    );
    const guardCityId = await getCurrentCityId();

    // routeId comes from the form. Verify it belongs to this city before ANY
    // read or write keyed on it: this save deletes and rebuilds every line for
    // routeId+entryDate, so a tampered id would wipe another city's entry for
    // the day. The frozen-bill guard below is city-scoped and wouldn't stop it.
    // Also carries the route's current vehicle, snapshotted onto a newly
    // created entry further down (see DailyRouteEntry.vehicleId in
    // schema.prisma) — one lookup serves both the check and the snapshot.
    const entryRoute = await prisma.route.findFirst({
      where: { id: parsed.data.routeId, cityId: guardCityId },
      select: { vehicleId: true },
    });

    if (!entryRoute) {
      return { status: "error", message: "Route not found in this city." };
    }

    // Read what's currently stored BEFORE the guard runs, so each submitted
    // customer's delivery can be compared with what it replaces.
    const stored = await prisma.dailyRouteEntry.findUnique({
      where: {
        routeId_entryDate: {
          routeId: parsed.data.routeId,
          entryDate: entryDateValue,
        },
      },
      select: {
        lines: {
          select: {
            customerId: true,
            skipped: true,
            productEntries: {
              select: { productId: true, quantity: true, rateSnapshot: true },
            },
          },
        },
      },
    });

    // Everyone this save could affect: only the customers being written. A
    // stored line for a customer who is not on the grid (an extra delivery, or
    // someone since removed from the sequence) is left exactly as it is below,
    // so it cannot change and is not checked.
    const affectedCustomerIds = [...new Set(parsed.data.lines.map((line) => line.customerId))];

    // Matched by CUSTOMER rather than route. A customer running two routes gets
    // one combined bill, issued against whichever route is flagged billsHere,
    // so matching on routeId would miss a frozen bill sitting on their other
    // route and let this save quietly change the data behind an issued bill.
    const storedSignatureByCustomer = new Map<string, string>();
    stored?.lines.forEach((line) => {
      storedSignatureByCustomer.set(
        line.customerId,
        deliverySignature(
          line.skipped,
          line.productEntries.map((productEntry) => ({
            productId: productEntry.productId,
            quantity: Number(productEntry.quantity),
            rateSnapshot: Number(productEntry.rateSnapshot),
          })),
        ),
      );
    });

    const submittedSignatureByCustomer = new Map<string, string>();
    parsed.data.lines.forEach((line) => {
      submittedSignatureByCustomer.set(line.customerId, deliverySignature(line.skipped, line.products));
    });

    const guardResult = await checkFrozenBillGuard(prisma, {
      cityId: guardCityId,
      billingMonth: billingMonthStart,
      subjects: affectedCustomerIds.map((customerId) => ({
        key: customerId,
        customerId,
        storedSignature: storedSignatureByCustomer.get(customerId) ?? ABSENT_SIGNATURE,
        submittedSignature: submittedSignatureByCustomer.get(customerId) ?? ABSENT_SIGNATURE,
      })),
    });

    if (guardResult.blocked) {
      await logAudit(prisma, {
        cityId: guardCityId,
        entityType: "DailyRouteEntry",
        action: "BLOCKED",
        summary: `Blocked daily entry save for route ${parsed.data.routeId} on ${parsed.data.entryDate}: ${guardResult.changedCustomerIds.length} customer(s) with ${guardResult.anyLocked ? "Locked" : "Generated"} bills would change.`,
        after: {
          routeId: parsed.data.routeId,
          entryDate: parsed.data.entryDate,
          changedCustomerIds: guardResult.changedCustomerIds,
        },
      });

      return {
        status: "error",
        blockedByBill: true,
        message: `${guardResult.changedCustomerIds.length} customer${guardResult.changedCustomerIds.length === 1 ? "" : "s"} on this route already ${
          guardResult.anyLocked ? "have Locked" : "have Generated"
        } bills this month and your changes would alter them. Revert those customers' bills to Draft on the Monthly Bills page — or revert this whole route+month below — then edit and regenerate.`,
      };
    }

    const cityId = await getCurrentCityId();

    await prisma.$transaction(async (tx) => {
      const entry = await tx.dailyRouteEntry.upsert({
        where: {
          routeId_entryDate: {
            routeId: parsed.data.routeId,
            entryDate: new Date(parsed.data.entryDate),
          },
        },
        update: {
          notes: parsed.data.notes.trim() || null,
          syncStatus: "DRAFT",
        },
        create: {
          routeId: parsed.data.routeId,
          vehicleId: entryRoute?.vehicleId ?? null,
          entryDate: new Date(parsed.data.entryDate),
          notes: parsed.data.notes.trim() || null,
          syncStatus: "DRAFT",
        },
        select: {
          id: true,
          lines: {
            select: {
              id: true,
              customerId: true,
              productEntries: {
                select: { productId: true, quantity: true },
              },
            },
          },
        },
      });

      // Only the submitted customers' lines are rebuilt. Lines for anyone not
      // on the grid are kept and marked as extra deliveries: deleting them
      // used to silently drop a real delivery whenever a customer had been
      // taken off the sequence after it was saved.
      const submittedIds = new Set(parsed.data.lines.map((line) => line.customerId));
      const replacedLines = entry.lines.filter((line) => submittedIds.has(line.customerId));
      const keptLines = entry.lines.filter((line) => !submittedIds.has(line.customerId));

      // Captured before the delete below, so a resave can tell "this
      // product was already 0 (or absent) and still is" — skip storing it —
      // apart from "this product had a real quantity before and is being
      // corrected to 0 now" — keep that as an explicit row rather than
      // letting the correction silently vanish.
      const previousQtyByCustomerProduct = new Map<string, number>();
      replacedLines.forEach((line) => {
        line.productEntries.forEach((productEntry) => {
          previousQtyByCustomerProduct.set(
            `${line.customerId}:${productEntry.productId}`,
            Number(productEntry.quantity),
          );
        });
      });

      if (replacedLines.length > 0) {
        await tx.dailyRouteEntryLineProduct.deleteMany({
          where: {
            lineId: {
              in: replacedLines.map((line) => line.id),
            },
          },
        });

        await tx.dailyRouteEntryLine.deleteMany({
          where: {
            id: { in: replacedLines.map((line) => line.id) },
          },
        });
      }

      if (keptLines.length > 0) {
        await tx.dailyRouteEntryLine.updateMany({
          where: { id: { in: keptLines.map((line) => line.id) }, isExtra: false },
          data: { isExtra: true, sequenceNo: 0 },
        });
      }

      for (const line of parsed.data.lines) {
        const createdLine = await tx.dailyRouteEntryLine.create({
          data: {
            entryId: entry.id,
            customerId: line.customerId,
            sequenceNo: line.sequenceNo,
            skipped: line.skipped,
            remarks: line.remarks.trim() || null,
          },
          select: {
            id: true,
          },
        });

        // A quantity that was never anything but 0 carries no information —
        // the edit form and every downstream reader (billing, reconciliation,
        // dashboards) already default a *missing* product row to 0 (see
        // src/lib/daily-entry.ts), so skipping it here is transparent and
        // meaningfully cuts row count (most customers only take a few of the
        // full product catalog on a given day). But a product that DID have
        // a real quantity before this save and is now being corrected down
        // to 0 keeps its row — that's a real edit worth a trail, not a
        // no-op, so it must not silently disappear.
        const productRows = line.products
          .filter((product) => {
            if (product.quantity > 0) {
              return true;
            }
            const previousQty = previousQtyByCustomerProduct.get(`${line.customerId}:${product.productId}`) ?? 0;
            return previousQty > 0;
          })
          .map((product) => ({
            lineId: createdLine.id,
            productId: product.productId,
            quantity: product.quantity,
            rateSnapshot: product.rateSnapshot,
          }));

        if (productRows.length > 0) {
          await tx.dailyRouteEntryLineProduct.createMany({
            data: productRows,
          });
        }
      }

      // Keep each customer+product's recent-order cache (see
      // CustomerProductRecentOrder in schema.prisma) in step with what was
      // just saved — this is what "usual order"/"unusual quantity" in Daily
      // Entry reads instead of re-scanning 45 days of raw deliveries on
      // every page load. Scoped to only the pairs whose quantity actually
      // changed this save, so an unedited route costs nothing here, and a
      // typical save (a handful of corrected cells) touches only those.
      //
      // Doesn't check line.skipped — there's no UI control that ever sets it
      // true today, so every submitted line is effectively unskipped. If a
      // skip control is ever added, a skipped line's quantities should be
      // excluded here the same way the old read path excluded them.
      const newQtyByCustomerProduct = new Map<string, number>();
      parsed.data.lines.forEach((line) => {
        line.products.forEach((product) => {
          newQtyByCustomerProduct.set(`${line.customerId}:${product.productId}`, product.quantity);
        });
      });

      const touchedPairKeys = new Set([
        ...previousQtyByCustomerProduct.keys(),
        ...newQtyByCustomerProduct.keys(),
      ]);
      const changedPairs = [...touchedPairKeys]
        .map((key) => {
          const [customerId, productId] = key.split(":");
          return {
            key,
            customerId,
            productId,
            newQty: newQtyByCustomerProduct.get(key) ?? 0,
          };
        })
        .filter((pair) => pair.newQty !== (previousQtyByCustomerProduct.get(pair.key) ?? 0));

      await updateRecentOrderCache(
        tx,
        changedPairs.map((pair) => ({
          customerId: pair.customerId,
          productId: pair.productId,
          date: parsed.data.entryDate,
          newQty: pair.newQty,
        })),
      );

      // Occasional sales and hand-typed rates, named in the trail.
      //
      // These ship before any permission system exists, so any office user can
      // sell anything at any price. The audit entry is therefore the entire
      // control, and it has to be able to answer "who charged this customer
      // 1,450 rupees for ghee, and when". One entry per save rather than one
      // per cell — a line per changed row would make the trail unreadable on a
      // six-hundred-customer round.
      const catalogue = new Map(
        (
          await tx.product.findMany({
            where: { cityId, isActive: true },
            select: { id: true, name: true, defaultRate: true, showInDailyEntry: true },
          })
        ).map((product) => [product.id, product]),
      );

      const notable: Array<{
        customerId: string;
        product: string;
        quantity: number;
        rate: number;
        catalogueRate: number;
        reason: "occasional" | "rate override";
      }> = [];

      for (const line of parsed.data.lines) {
        for (const product of line.products) {
          const known = catalogue.get(product.productId);

          if (!known || product.quantity <= 0) {
            continue;
          }

          const catalogueRate = Number(known.defaultRate);
          const occasional = !known.showInDailyEntry;
          const overridden = Math.abs(product.rateSnapshot - catalogueRate) > 0.001;

          if (occasional || overridden) {
            notable.push({
              customerId: line.customerId,
              product: known.name,
              quantity: product.quantity,
              rate: product.rateSnapshot,
              catalogueRate,
              reason: occasional ? "occasional" : "rate override",
            });
          }
        }
      }

      const lineCount = parsed.data.lines.length;
      await logAudit(tx, {
        cityId,
        entityType: "DailyRouteEntry",
        entityId: entry.id,
        action: "SAVE",
        summary:
          `Saved daily entry for route ${parsed.data.routeId} on ${parsed.data.entryDate} ` +
          `(${lineCount} customer line${lineCount === 1 ? "" : "s"}` +
          (notable.length > 0
            ? `, ${notable.length} occasional or hand-priced item${notable.length === 1 ? "" : "s"}`
            : "") +
          `).`,
        after: {
          routeId: parsed.data.routeId,
          entryDate: parsed.data.entryDate,
          lineCount,
          ...(notable.length > 0 ? { notable } : {}),
        },
      });
    });

    revalidatePath("/daily-entry");
    return { status: "success", message: "Daily entry saved." };
  } catch (error) {
    return { status: "error", message: getKnownErrorMessage(error) };
  }
}

// Re-open a whole route+month's bills for editing in one click — the escape
// hatch offered from the Daily Entry block banner. The save guard itself is
// per-customer (it only blocks when a frozen customer's delivery actually
// changes), so per-customer reverts on the Monthly Bills page are the precise
// tool; this is the bulk convenience for "just reopen the month". Reverting to
// Draft returns each bill's collections to the open balance; regenerating (or
// re-locking) rebuilds them.
export async function revertMonthBillsToDraft(
  _prevState: DailyEntryActionState = idleState,
  formData: FormData,
): Promise<DailyEntryActionState> {
  void _prevState;

  const parsed = revertSchema.safeParse({
    routeId: String(formData.get("routeId") ?? ""),
    entryDate: String(formData.get("entryDate") ?? ""),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  try {
    const entryDateValue = new Date(parsed.data.entryDate);
    const billingMonthStart = new Date(
      Date.UTC(entryDateValue.getUTCFullYear(), entryDateValue.getUTCMonth(), 1),
    );

    const cityId = await getCurrentCityId();

    // Same ownership check as saveDailyEntry: routeId comes from the form,
    // and the updateMany below reverts bills keyed on it. A tampered id
    // would silently reopen another city's GENERATED/LOCKED bills to DRAFT.
    const route = await prisma.route.findFirst({
      where: { id: parsed.data.routeId, cityId },
      select: { id: true },
    });

    if (!route) {
      return { status: "error", message: "Route not found in this city." };
    }

    const result = await prisma.monthlyBill.updateMany({
      where: {
        routeId: parsed.data.routeId,
        billingMonth: billingMonthStart,
        status: { in: ["GENERATED", "LOCKED"] },
      },
      data: { status: "DRAFT" },
    });

    if (result.count === 0) {
      return {
        status: "success",
        message: "No generated bills to revert — this date is already editable.",
      };
    }

    await logAudit(prisma, {
      cityId,
      entityType: "MonthlyBill",
      action: "STATUS_CHANGE",
      summary: `Reverted ${result.count} bill${result.count === 1 ? "" : "s"} to Draft to edit daily entry for route ${parsed.data.routeId} (${parsed.data.entryDate}).`,
      after: { routeId: parsed.data.routeId, entryDate: parsed.data.entryDate, revertedCount: result.count },
    });

    revalidatePath("/daily-entry");
    revalidatePath("/monthly-bills");
    return {
      status: "success",
      message: `${result.count} bill${result.count === 1 ? "" : "s"} reverted to Draft. You can edit and save now.`,
    };
  } catch (error) {
    return { status: "error", message: getKnownErrorMessage(error) };
  }
}

// ---- Extra deliveries (customers not on this route's sequence) ----
//
// Edited one customer at a time, outside the grid save, so an extra can never
// be lost or rewritten by saving the route. Same city and bill-lock rules as
// the driver app (see src/lib/extra-deliveries.ts).

export type ExtraSearchState = { status: "ok"; results: ExtraSearchResult[] } | { status: "error"; message: string };

async function routeInCity(routeId: string, cityId: string) {
  return prisma.route.findFirst({ where: { id: routeId, cityId }, select: { id: true, code: true, vehicleId: true } });
}

export async function searchExtraCustomersAction(routeId: string, entryDate: string, query: string): Promise<ExtraSearchState> {
  try {
    const cityId = await getCurrentCityId();
    if (!(await routeInCity(routeId, cityId))) return { status: "error", message: "Route not found in this city." };
    return { status: "ok", results: await searchExtraCustomers({ cityId, routeId, date: entryDate, query }) };
  } catch (error) {
    return { status: "error", message: getKnownErrorMessage(error) };
  }
}

const extraSaveSchema = z.object({
  routeId: z.string().uuid(),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date."),
  customerId: z.string().uuid(),
  products: z.array(productLineSchema).max(100),
});

export async function saveExtraDeliveryAction(input: {
  routeId: string;
  entryDate: string;
  customerId: string;
  products: Array<{ productId: string; quantity: number; rateSnapshot: number }>;
}): Promise<DailyEntryActionState> {
  const parsed = extraSaveSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message };

  try {
    const cityId = await getCurrentCityId();
    const route = await routeInCity(parsed.data.routeId, cityId);
    if (!route) return { status: "error", message: "Route not found in this city." };

    const result = await saveExtraLine({
      cityId,
      routeId: route.id,
      date: parsed.data.entryDate,
      customerId: parsed.data.customerId,
      products: parsed.data.products,
      createVehicleId: route.vehicleId,
      createSyncStatus: "DRAFT",
    });
    if (!result.ok) return { status: "error", message: result.error };

    await logAudit(prisma, {
      cityId,
      entityType: "DailyRouteEntry",
      action: "SAVE_EXTRA",
      summary: `Saved extra delivery on route ${route.code} for ${parsed.data.entryDate}`,
      after: { routeId: route.id, entryDate: parsed.data.entryDate, customerId: parsed.data.customerId, products: parsed.data.products },
    });
    revalidatePath("/daily-entry");
    return { status: "success", message: "Extra delivery saved." };
  } catch (error) {
    return { status: "error", message: getKnownErrorMessage(error) };
  }
}

export async function removeExtraDeliveryAction(input: { routeId: string; entryDate: string; customerId: string }): Promise<DailyEntryActionState> {
  const parsed = extraSaveSchema.omit({ products: true }).safeParse(input);
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message };

  try {
    const cityId = await getCurrentCityId();
    const route = await routeInCity(parsed.data.routeId, cityId);
    if (!route) return { status: "error", message: "Route not found in this city." };

    const result = await removeExtraLine({ cityId, routeId: route.id, date: parsed.data.entryDate, customerId: parsed.data.customerId });
    if (!result.ok) return { status: "error", message: result.error };

    await logAudit(prisma, {
      cityId,
      entityType: "DailyRouteEntry",
      action: "REMOVE_EXTRA",
      summary: `Removed extra delivery on route ${route.code} for ${parsed.data.entryDate}`,
      after: { routeId: route.id, entryDate: parsed.data.entryDate, customerId: parsed.data.customerId },
    });
    revalidatePath("/daily-entry");
    return { status: "success", message: "Extra delivery removed." };
  } catch (error) {
    return { status: "error", message: getKnownErrorMessage(error) };
  }
}
