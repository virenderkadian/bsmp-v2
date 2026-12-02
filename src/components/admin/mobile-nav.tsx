"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "@/app/login/actions";
import { LogoutIcon, XIcon } from "@/components/admin/icons";
import { visibleNavigationFor } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import type { CurrentUser } from "@/lib/current-user";

// The sidebar only exists from the lg breakpoint up, so on a phone or small tablet this
// drawer is the only way to move between screens. It lists exactly what the sidebar lists
// (same role filtering) and closes when a link is chosen, on Escape, or on a tap outside.
export function MobileNav({
  user,
  open,
  onClose,
}: {
  user: CurrentUser | null;
  open: boolean;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const items = visibleNavigationFor(user?.role);

  useEffect(() => {
    if (!open) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    // The page behind must not scroll while the menu is open.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 lg:hidden print:hidden" role="dialog" aria-modal="true" aria-label="Main menu">
      <button type="button" aria-label="Close menu" onClick={onClose} className="absolute inset-0 bg-black/40" />

      <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-sidebar-border bg-sidebar-bg py-4">
        <div className="flex items-center justify-between px-4 pb-4">
          <p className="text-sm font-medium text-text-primary">BSMP OPS V2</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="flex h-10 w-10 items-center justify-center rounded-md text-sidebar-text-muted transition-colors hover:bg-sidebar-hover-bg hover:text-text-primary"
          >
            <XIcon className="h-5 w-5" />
          </button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto border-t border-sidebar-border px-3 py-3">
          <div className="flex flex-col gap-1">
            {items.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onClose}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
                    active
                      ? "bg-sidebar-active-bg text-accent-soft-text"
                      : "text-sidebar-text hover:bg-sidebar-hover-bg hover:text-text-primary",
                  )}
                >
                  <Icon className={cn("h-4 w-4 shrink-0", active ? "text-accent" : "text-sidebar-icon-muted")} />
                  <span>{item.title}</span>
                </Link>
              );
            })}
          </div>
        </nav>

        <div className="flex items-center gap-3 border-t border-sidebar-border px-4 pt-4">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-text-primary">{user?.fullName ?? "Signed in"}</p>
          </div>
          <button
            type="button"
            onClick={() => signOut()}
            aria-label="Log out"
            className="flex h-10 items-center gap-2 rounded-lg px-3 text-sm text-sidebar-text transition-colors hover:bg-sidebar-hover-bg hover:text-text-primary"
          >
            <LogoutIcon className="h-4 w-4" />
            Log out
          </button>
        </div>
      </aside>
    </div>
  );
}
