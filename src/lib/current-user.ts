import { cache } from "react";
import type { City, User, UserCityAssignment } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createClient } from "@/lib/supabase/server";
import { isAdminRole } from "@/lib/permissions";

export type CurrentUser = User & {
  cityAssignments: Array<UserCityAssignment & { city: City }>;
};

// Resolves the signed-in Supabase Auth user to their matching public.User
// row (same id, created when a superadmin adds them — see
// src/app/settings/user-actions.ts). Returns null when signed out, or when
// auth exists but the User row hasn't been created/is deactivated.
//
// Wrapped in React cache(): a page render calls this (directly, and through
// getCurrentCityId) many times, and each uncached call was a network round
// trip to Supabase Auth plus a DB read — ~12k /auth/v1/user calls a day for
// 4 users. cache() dedupes per request only, so it never leaks across users.
export const getCurrentUser = cache(async function getCurrentUser(): Promise<CurrentUser | null> {
  const supabase = await createClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();

  if (!authUser) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: authUser.id },
    include: {
      cityAssignments: {
        include: { city: true },
        orderBy: { city: { name: "asc" } },
      },
    },
  });

  if (!user || !user.isActive) {
    return null;
  }

  return user;
});

// Throws rather than returning null/false so every call site fails closed —
// city and user management (src/app/settings/city-actions.ts,
// src/app/settings/user-actions.ts) is superadmin-only, and a missed check
// there would let a city-scoped admin edit global records.
export async function requireSuperadmin(): Promise<CurrentUser> {
  const user = await getCurrentUser();

  if (!user || user.role !== "SUPERADMIN") {
    throw new Error("Only a superadmin can perform this action.");
  }

  return user;
}

// Every server action starts with one of these. They throw rather than return
// so a forgotten check can't be silently ignored by the caller — the action
// fails closed. A signed-in Supabase session whose User row is missing or
// deactivated counts as signed out (getCurrentUser returns null for it);
// without this, getCurrentCityId would fall back to the first city and let a
// deactivated account keep writing.
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();

  if (!user) {
    throw new Error("Your session has ended or your account is inactive. Please sign in again.");
  }

  return user;
}

// Money-affecting and master-data actions (see src/lib/permissions.ts).
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser();

  if (!isAdminRole(user.role)) {
    throw new Error("Only an admin can do this.");
  }

  return user;
}
