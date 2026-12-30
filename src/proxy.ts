import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { isBillHost } from "@/lib/bill-host";

// /reset-password must be public even though it's part of an auth flow: the
// recovery code in its URL is only exchanged for a session client-side
// (see reset-password-form.tsx), so on the very first request that lands
// here there's no session cookie yet — gating it here would redirect the
// user to /login before that exchange ever gets a chance to run.
// /api/driver is the mobile driver API: it authenticates with its own Bearer
// JWT (see src/lib/driver-auth.ts requireDriver), never Supabase cookies, so
// the Supabase gate here must not intercept it — without this exemption every
// driver call gets 307-redirected to /login and the app can never talk to a
// deployed environment.
// /api/admin-app is the mobile app's admin sign-in and vehicle list (see
// src/lib/admin-app-auth.ts): it checks the password itself and answers with its
// own Bearer token, so — as with /api/driver — the Supabase cookie gate must not
// intercept it.
// /api/notifications is the office-PC sender agent (see
// src/lib/notifications/agent-auth.ts): it authenticates with its own Bearer
// shared secret, never Supabase cookies, so — exactly as with /api/driver — the
// gate below must not intercept it or the agent can only ever receive a 307 to
// /login and no message is ever sent.
// /privacy is the BSMP Driver app's privacy policy, linked from the Google Play
// listing — it must be readable by anyone, signed in or not.
// /b/ is the page behind a WhatsApp "View bill" button (see src/lib/bill-link.ts):
// it opens one customer's bill with no login, protected by a signed expiring
// token in the URL. Trailing slash on purpose — this is matched with startsWith,
// and a bare "/b" would also open every route that happens to begin with b.
// /api/cron is for Vercel Cron: it authenticates with its own Bearer CRON_SECRET
// (see src/app/api/cron/notifications/route.ts), never Supabase cookies.
const PUBLIC_PATHS = [
  "/login",
  "/privacy",
  "/b/",
  "/api/cron/",
  "/forgot-password",
  "/reset-password",
  "/api/driver",
  "/api/admin-app",
  "/api/notifications",
];

export async function proxy(request: NextRequest) {
  // bill.bsmp.in serves the customer's bill page and nothing else (see src/lib/bill-host.ts).
  if (isBillHost(request.headers.get("host"))) {
    // A plain 404 for anything else, with no redirect that would reveal the office host.
    return request.nextUrl.pathname.startsWith("/b/")
      ? NextResponse.next({ request })
      : new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Do not add logic between createServerClient and getUser() — it refreshes
  // the session token, and skipping it causes intermittent random sign-outs.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isPublicPath = PUBLIC_PATHS.some((path) => request.nextUrl.pathname.startsWith(path));

  if (!user && !isPublicPath) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }

  if (user && request.nextUrl.pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
