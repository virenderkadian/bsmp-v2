"use server";

import { requireAdmin, requireUser } from "@/lib/current-user";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentCityId } from "@/lib/current-city";
import { nextCustomerCode, nextCustomerCodes } from "@/lib/customer-code";
import { hashPin } from "@/lib/driver-auth";
import { prisma } from "@/lib/prisma";

export type ActionState = {
  status: "idle" | "success" | "error";
  message?: string;
  // Customers who already carry the name being created. Returned instead of a
  // bare error so the operator can see WHO they would be duplicating — with
  // the area and round that tell them apart — and either pick the existing
  // person or confirm this really is somebody new.
  //
  // Names collide constantly here: 10 groups share a name exactly (RAHUL is
  // four different people) and 154 customers share a leading house number.
  // Blocking outright would be wrong; creating silently is how the wrong
  // customer ends up on a round.
  duplicates?: Array<{ code: string; name: string; area: string | null; round: string | null }>;
};

const idleState: ActionState = { status: "idle" };

const optionalDisplayOrderSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.coerce.number().int().min(0, "Display order cannot be negative.").optional(),
);

const productSchema = z.object({
  code: z.string().trim().min(1, "Code is required."),
  name: z.string().trim().min(2, "Name is required."),
  shortName: z.string().trim().max(24, "Short name should be 24 characters or less.").optional(),
  unit: z.string().trim().min(1, "Unit is required."),
  defaultRate: z.coerce.number().positive("Default rate must be greater than zero."),
  displayOrder: optionalDisplayOrderSchema,
  showInDailyEntry: z.boolean().optional(),
  includeInReconciliation: z.boolean().optional(),
});

const vehicleSchema = z.object({
  code: z.string().trim().min(2, "Code is required."),
  name: z.string().trim().min(2, "Vehicle name is required."),
  registration: z.string().trim().optional(),
  // The business's own payee id for this round, not the driver's — it exists
  // so an incoming credit says which round it came from. Empty falls back to
  // the city's business profile.
  upiId: z.string().trim().optional(),
});

const routeSchema = z.object({
  code: z.string().trim().min(2, "Code is required."),
  name: z.string().trim().min(2, "Route name is required."),
  shift: z.enum(["MORNING", "EVENING"]),
  // Required. A route without a vehicle is invisible on the collections sheet,
  // which is organised by vehicle — its customers would silently become
  // uncollectable. The column is NOT NULL for the same reason.
  vehicleId: z.string().trim().min(1, "Vehicle is required."),
  driverName: z.string().trim().optional(),
  driverPhone: z.string().trim().optional(),
});

const customerSchema = z.object({
  code: z.string().trim().min(2, "Code is required."),
  name: z.string().trim().min(2, "Customer name is required."),
  area: z.string().trim().optional(),
  mobile: z.string().trim().optional(),
  openingBalance: z.coerce.number().min(0, "Opening balance cannot be negative."),
});

// Code is auto-generated on create (see nextCustomerCode) — this schema
// deliberately excludes it. customerSchema above still carries a required
// code for updateCustomer, where it stays manually editable.
const customerCreateSchema = customerSchema.omit({ code: true });

const idSchema = z.string().trim().min(1, "Record id is required.");

const vehiclePinSchema = z.object({
  id: idSchema,
  pin: z.string().trim().regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits."),
});

const activeStateSchema = z.object({
  id: idSchema,
  isActive: z.enum(["true", "false"]),
});

function getValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function asOptional(value: string) {
  return value.trim() === "" ? undefined : value.trim();
}

function asNullable(value: string) {
  return value.trim() === "" ? null : value.trim();
}

async function runAction(action: () => Promise<void>, successMessage: string): Promise<ActionState> {
  try {
    await action();
    revalidatePath("/products");
    revalidatePath("/customers");
    revalidatePath("/routes");
    revalidatePath("/daily-entry");
    revalidatePath("/monthly-route-sequence");
    revalidatePath("/monthly-bills");
    return { status: "success", message: successMessage };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        const target = Array.isArray(error.meta?.target) ? error.meta.target.join(", ") : "unique field";

        if (target.includes("code")) {
          return {
            status: "error",
            message: "This code already exists. Please use a different code.",
          };
        }

        return {
          status: "error",
          message: `A record with the same ${target} already exists.`,
        };
      }
    }

    const message = error instanceof Error ? error.message : "Something went wrong.";
    return { status: "error", message };
  }
}

export async function createProduct(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = productSchema.safeParse({
    code: getValue(formData, "code"),
    name: getValue(formData, "name"),
    shortName: formData.has("shortName") ? getValue(formData, "shortName") : undefined,
    unit: getValue(formData, "unit"),
    defaultRate: getValue(formData, "defaultRate"),
    displayOrder: formData.has("displayOrder") ? getValue(formData, "displayOrder") : undefined,
    showInDailyEntry: formData.has("showInDailyEntry")
      ? getValue(formData, "showInDailyEntry") === "true"
      : undefined,
    includeInReconciliation: formData.has("includeInReconciliation")
      ? getValue(formData, "includeInReconciliation") === "true"
      : undefined,
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  return runAction(async () => {
    const cityId = await getCurrentCityId();
    const nextDisplayOrder =
      parsed.data.displayOrder ??
      ((await prisma.product.aggregate({
        where: { cityId },
        _max: {
          displayOrder: true,
        },
      }))._max.displayOrder ?? 0) + 1;

    await prisma.product.create({
      data: {
        cityId,
        code: parsed.data.code,
        name: parsed.data.name,
        shortName: asNullable(parsed.data.shortName ?? ""),
        unit: parsed.data.unit,
        defaultRate: parsed.data.defaultRate,
        displayOrder: nextDisplayOrder,
        showInDailyEntry: parsed.data.showInDailyEntry ?? true,
        includeInReconciliation: parsed.data.includeInReconciliation ?? false,
      },
    });
  }, "Product created.");
}

export async function updateProduct(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = productSchema.extend({ id: idSchema }).safeParse({
    id: getValue(formData, "id"),
    code: getValue(formData, "code"),
    name: getValue(formData, "name"),
    shortName: formData.has("shortName") ? getValue(formData, "shortName") : undefined,
    unit: getValue(formData, "unit"),
    defaultRate: getValue(formData, "defaultRate"),
    displayOrder: formData.has("displayOrder") ? getValue(formData, "displayOrder") : undefined,
    showInDailyEntry: formData.has("showInDailyEntry")
      ? getValue(formData, "showInDailyEntry") === "true"
      : undefined,
    includeInReconciliation: formData.has("includeInReconciliation")
      ? getValue(formData, "includeInReconciliation") === "true"
      : undefined,
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  return runAction(async () => {
    const updateData: Prisma.ProductUpdateInput = {
      code: parsed.data.code,
      name: parsed.data.name,
      unit: parsed.data.unit,
      defaultRate: parsed.data.defaultRate,
    };

    if (parsed.data.shortName !== undefined) {
      updateData.shortName = asNullable(parsed.data.shortName);
    }

    if (parsed.data.displayOrder !== undefined) {
      updateData.displayOrder = parsed.data.displayOrder;
    }

    if (parsed.data.showInDailyEntry !== undefined) {
      updateData.showInDailyEntry = parsed.data.showInDailyEntry;
    }

    if (parsed.data.includeInReconciliation !== undefined) {
      updateData.includeInReconciliation = parsed.data.includeInReconciliation;
    }

    await prisma.product.update({
      where: { id: parsed.data.id },
      data: updateData,
    });
  }, "Product updated.");
}

export async function createVehicle(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = vehicleSchema.safeParse({
    code: getValue(formData, "code"),
    name: getValue(formData, "name"),
    registration: getValue(formData, "registration"),
    upiId: getValue(formData, "upiId"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  return runAction(async () => {
    await prisma.vehicle.create({
      data: {
        cityId: await getCurrentCityId(),
        code: parsed.data.code,
        name: parsed.data.name,
        registration: asOptional(parsed.data.registration ?? ""),
        upiId: asOptional(parsed.data.upiId ?? ""),
      },
    });
  }, "Vehicle created.");
}

export async function updateVehicle(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = vehicleSchema.extend({ id: idSchema }).safeParse({
    id: getValue(formData, "id"),
    code: getValue(formData, "code"),
    name: getValue(formData, "name"),
    registration: getValue(formData, "registration"),
    upiId: getValue(formData, "upiId"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  return runAction(async () => {
    await prisma.vehicle.update({
      where: { id: parsed.data.id },
      data: {
        code: parsed.data.code,
        name: parsed.data.name,
        registration: asOptional(parsed.data.registration ?? ""),
        upiId: asOptional(parsed.data.upiId ?? ""),
      },
    });
  }, "Vehicle updated.");
}

// Sets/resets the driver mobile-app login PIN for a vehicle. Stores only a
// scrypt hash (see src/lib/driver-auth.ts), never the PIN. The vehicle.update
// is city-scoped by the Prisma backstop once getCurrentCityId() sets context.
export async function setVehiclePin(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = vehiclePinSchema.safeParse({
    id: getValue(formData, "id"),
    pin: getValue(formData, "pin"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  return runAction(async () => {
    await getCurrentCityId();
    await prisma.vehicle.update({
      where: { id: parsed.data.id },
      data: { pinHash: hashPin(parsed.data.pin), pinUpdatedAt: new Date() },
    });
  }, "Driver PIN updated.");
}

export async function createRoute(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = routeSchema.safeParse({
    code: getValue(formData, "code"),
    name: getValue(formData, "name"),
    shift: getValue(formData, "shift"),
    vehicleId: getValue(formData, "vehicleId"),
    driverName: getValue(formData, "driverName"),
    driverPhone: getValue(formData, "driverPhone"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  return runAction(async () => {
    await prisma.route.create({
      data: {
        cityId: await getCurrentCityId(),
        code: parsed.data.code,
        name: parsed.data.name,
        shift: parsed.data.shift,
        vehicleId: parsed.data.vehicleId,
        driverName: asNullable(parsed.data.driverName ?? ""),
        driverPhone: asNullable(parsed.data.driverPhone ?? ""),
      },
    });
  }, "Route created.");
}

export async function updateRoute(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = routeSchema.extend({ id: idSchema }).safeParse({
    id: getValue(formData, "id"),
    code: getValue(formData, "code"),
    name: getValue(formData, "name"),
    shift: getValue(formData, "shift"),
    vehicleId: getValue(formData, "vehicleId"),
    driverName: getValue(formData, "driverName"),
    driverPhone: getValue(formData, "driverPhone"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  return runAction(async () => {
    await prisma.route.update({
      where: { id: parsed.data.id },
      data: {
        code: parsed.data.code,
        name: parsed.data.name,
        shift: parsed.data.shift,
        vehicleId: parsed.data.vehicleId,
        driverName: asNullable(parsed.data.driverName ?? ""),
        driverPhone: asNullable(parsed.data.driverPhone ?? ""),
      },
    });
  }, "Route updated.");
}

// Active customers in this city already carrying the same name, with what
// actually distinguishes them: the area, and the round they are on this month.
// The customer code is deliberately not the answer — "ROHTAKCID0398" means
// nothing to whoever is building a sheet, whereas "KANHELI · NAVEEN EVENING"
// does.
async function findCustomersNamed(cityId: string, name: string) {
  const month = new Date();
  const sequenceMonth = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1));

  const matches = await prisma.customer.findMany({
    where: { cityId, isActive: true, name: { equals: name.trim(), mode: "insensitive" } },
    select: { id: true, code: true, name: true, area: true },
    orderBy: { code: "asc" },
    take: 10,
  });

  if (matches.length === 0) {
    return [];
  }

  const rounds = await prisma.monthlyRouteCustomerSequence.findMany({
    where: {
      customerId: { in: matches.map((match) => match.id) },
      sequenceMonth,
      status: "ACTIVE",
    },
    select: { customerId: true, route: { select: { name: true } } },
  });
  const roundByCustomer = new Map(rounds.map((row) => [row.customerId, row.route.name]));

  return matches.map((match) => ({
    code: match.code,
    name: match.name,
    area: match.area,
    round: roundByCustomer.get(match.id) ?? null,
  }));
}

export async function createCustomer(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = customerCreateSchema.safeParse({
    name: getValue(formData, "name"),
    area: getValue(formData, "area"),
    mobile: getValue(formData, "mobile"),
    openingBalance: getValue(formData, "openingBalance"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  const cityIdForCheck = await getCurrentCityId();
  const duplicates = await findCustomersNamed(cityIdForCheck, parsed.data.name);

  if (duplicates.length > 0) {
    const area = (parsed.data.area ?? "").trim();

    // An area is only demanded when the name is ambiguous. Requiring it of
    // everyone would mean backfilling 688 records to fix a problem that
    // currently affects three; requiring it exactly here closes the gap for
    // every future collision at no cost to anybody else.
    if (area === "") {
      return {
        status: "error",
        message: `Another customer is already called “${parsed.data.name}”. Add an area so the two can be told apart.`,
        duplicates,
      };
    }

    // Seen the list and still went ahead — that is the operator saying this is
    // genuinely a different person, which is usually true.
    if (getValue(formData, "confirmDuplicate") !== "true") {
      return {
        status: "error",
        message: `${duplicates.length === 1 ? "A customer" : `${duplicates.length} customers`} already named “${parsed.data.name}”. Check it isn't one of these before adding another.`,
        duplicates,
      };
    }
  }

  return runAction(async () => {
    const cityId = cityIdForCheck;

    // Two customers created at nearly the same moment could compute the
    // same "next" code before either commits — retry with a freshly
    // recomputed code on that specific conflict rather than surfacing it
    // as an error, since the user never typed a code to begin with.
    for (let attempt = 0; ; attempt += 1) {
      const code = await nextCustomerCode(prisma, cityId);

      try {
        await prisma.customer.create({
          data: {
            cityId,
            code,
            name: parsed.data.name,
            area: asOptional(parsed.data.area ?? ""),
            mobile: asOptional(parsed.data.mobile ?? ""),
            openingBalance: parsed.data.openingBalance,
          },
        });
        return;
      } catch (error) {
        const isCodeConflict =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002" &&
          Array.isArray(error.meta?.target) &&
          error.meta.target.includes("code");

        if (!isCodeConflict || attempt >= 4) {
          throw error;
        }
      }
    }
  }, "Customer created.");
}

const bulkCustomerRowSchema = z.object({
  name: z.string().trim().min(2, "Each customer needs a name (min 2 characters)."),
  mobile: z.string().trim().optional(),
  area: z.string().trim().optional(),
  openingBalance: z.coerce.number().min(0, "Opening balance cannot be negative."),
});

export async function createCustomersBulk(
  _prevState: ActionState = idleState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  void _prevState;

  let rawRows: unknown;
  try {
    rawRows = JSON.parse(getValue(formData, "customersJson") || "[]");
  } catch {
    return { status: "error", message: "Could not read the customer rows." };
  }

  const parsed = z.array(bulkCustomerRowSchema).min(1, "Add at least one customer.").safeParse(rawRows);

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  const rows = parsed.data;
  const cityIdForCheck = await getCurrentCityId();

  // Bulk add is the fastest way to introduce duplicates — a whole round pasted
  // at once, with nothing checking the names. Two kinds of collision matter:
  // against customers already in the city, and within the paste itself.
  const seen = new Map<string, number>();
  const repeatedInPaste: string[] = [];
  rows.forEach((row) => {
    const key = row.name.trim().toUpperCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count === 2) {
      repeatedInPaste.push(row.name.trim());
    }
  });

  const existing = await prisma.customer.findMany({
    where: {
      cityId: cityIdForCheck,
      isActive: true,
      name: { in: [...new Set(rows.map((row) => row.name.trim()))], mode: "insensitive" },
    },
    select: { name: true },
  });
  const clashingWithExisting = [...new Set(existing.map((match) => match.name))];

  if ((clashingWithExisting.length > 0 || repeatedInPaste.length > 0) &&
      getValue(formData, "confirmDuplicate") !== "true") {
    const parts: string[] = [];
    if (clashingWithExisting.length > 0) {
      parts.push(
        `already in this city: ${clashingWithExisting.slice(0, 5).join(", ")}${clashingWithExisting.length > 5 ? ` and ${clashingWithExisting.length - 5} more` : ""}`,
      );
    }
    if (repeatedInPaste.length > 0) {
      parts.push(
        `repeated in this paste: ${repeatedInPaste.slice(0, 5).join(", ")}${repeatedInPaste.length > 5 ? ` and ${repeatedInPaste.length - 5} more` : ""}`,
      );
    }
    return {
      status: "error",
      message: `Some names are not unique — ${parts.join("; ")}. Check these aren't the same people before adding, then confirm to continue.`,
    };
  }

  return runAction(async () => {
    const cityId = cityIdForCheck;

    await prisma.$transaction(async (tx) => {
      // Compute the whole run of codes from one max-scan so the batch gets
      // contiguous codes, then createMany in a single insert.
      const codes = await nextCustomerCodes(tx, cityId, rows.length);
      await tx.customer.createMany({
        data: rows.map((row, index) => ({
          cityId,
          code: codes[index],
          name: row.name,
          area: asOptional(row.area ?? ""),
          mobile: asOptional(row.mobile ?? ""),
          openingBalance: row.openingBalance,
        })),
      });
    });
  }, `Added ${rows.length} customer${rows.length === 1 ? "" : "s"}.`);
}

export async function updateCustomer(_prevState: ActionState = idleState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  void _prevState;
  const parsed = customerSchema.extend({ id: idSchema }).safeParse({
    id: getValue(formData, "id"),
    code: getValue(formData, "code"),
    name: getValue(formData, "name"),
    area: getValue(formData, "area"),
    mobile: getValue(formData, "mobile"),
    openingBalance: getValue(formData, "openingBalance"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  // Renaming into a collision is the same mistake as creating one, so it gets
  // the same treatment: show who else carries the name, and let the operator
  // decide. Only the OTHER customers count — a customer never clashes with
  // itself when its name is left alone.
  const cityIdForCheck = await getCurrentCityId();
  const duplicates = (await findCustomersNamed(cityIdForCheck, parsed.data.name)).filter(
    (match) => match.code !== parsed.data.code,
  );

  if (duplicates.length > 0 && getValue(formData, "confirmDuplicate") !== "true") {
    return {
      status: "error",
      message: `${duplicates.length === 1 ? "Another customer is" : `${duplicates.length} other customers are`} already called “${parsed.data.name}”. Confirm this is a different person.`,
      duplicates,
    };
  }

  return runAction(async () => {
    await prisma.customer.update({
      where: { id: parsed.data.id },
      data: {
        code: parsed.data.code,
        name: parsed.data.name,
        area: asOptional(parsed.data.area ?? ""),
        mobile: asOptional(parsed.data.mobile ?? ""),
        openingBalance: parsed.data.openingBalance,
      },
    });
  }, "Customer updated.");
}

export async function setCustomerActiveState(
  _prevState: ActionState = idleState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  void _prevState;

  const parsed = activeStateSchema.safeParse({
    id: getValue(formData, "id"),
    isActive: getValue(formData, "isActive"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  const nextActiveState = parsed.data.isActive === "true";

  return runAction(
    async () => {
      await prisma.customer.update({
        where: { id: parsed.data.id },
        data: {
          isActive: nextActiveState,
        },
      });
    },
    nextActiveState ? "Customer activated." : "Customer made inactive.",
  );
}

export async function setProductActiveState(
  _prevState: ActionState = idleState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  void _prevState;

  const parsed = activeStateSchema.safeParse({
    id: getValue(formData, "id"),
    isActive: getValue(formData, "isActive"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  const nextActiveState = parsed.data.isActive === "true";

  return runAction(
    async () => {
      await prisma.product.update({
        where: { id: parsed.data.id },
        data: {
          isActive: nextActiveState,
        },
      });
    },
    nextActiveState ? "Product activated." : "Product made inactive.",
  );
}

export async function setRouteActiveState(
  _prevState: ActionState = idleState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  void _prevState;

  const parsed = activeStateSchema.safeParse({
    id: getValue(formData, "id"),
    isActive: getValue(formData, "isActive"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  const nextActiveState = parsed.data.isActive === "true";

  return runAction(
    async () => {
      await prisma.route.update({
        where: { id: parsed.data.id },
        data: {
          isActive: nextActiveState,
        },
      });
    },
    nextActiveState ? "Route activated." : "Route made inactive.",
  );
}

export async function setVehicleActiveState(
  _prevState: ActionState = idleState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  void _prevState;

  const parsed = activeStateSchema.safeParse({
    id: getValue(formData, "id"),
    isActive: getValue(formData, "isActive"),
  });

  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message };
  }

  const nextActiveState = parsed.data.isActive === "true";

  return runAction(
    async () => {
      await prisma.vehicle.update({
        where: { id: parsed.data.id },
        data: {
          isActive: nextActiveState,
        },
      });
    },
    nextActiveState ? "Vehicle activated." : "Vehicle made inactive.",
  );
}

export type GlobalCustomerSearchResult = {
  id: string;
  code: string;
  name: string;
  area: string | null;
  mobile: string | null;
};

// Cmd/Ctrl+K global search. Same on-demand shape as
// searchMonthlySequenceCustomers (src/app/monthly-route-sequence/actions.ts)
// — bounded to a handful of matches rather than a city-wide list — but with
// no "browse on focus" case: there's no natural set to show before typing
// here, so an empty query returns nothing.
export async function searchCustomersGlobal(query: string): Promise<GlobalCustomerSearchResult[]> {
  await requireUser();
  const cityId = await getCurrentCityId();
  const trimmed = query.trim();

  if (trimmed === "") {
    return [];
  }

  return prisma.customer.findMany({
    where: {
      cityId,
      isActive: true,
      OR: [
        { code: { contains: trimmed, mode: "insensitive" } },
        { name: { contains: trimmed, mode: "insensitive" } },
        { area: { contains: trimmed, mode: "insensitive" } },
        { mobile: { contains: trimmed, mode: "insensitive" } },
      ],
    },
    orderBy: { code: "asc" },
    take: 8,
    select: { id: true, code: true, name: true, area: true, mobile: true },
  });
}
