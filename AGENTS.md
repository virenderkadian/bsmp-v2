<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# BSMPOPS V2 — core project context

Dairy delivery operations + billing platform. Multi-city. One repo, three apps:

| Folder | What | Stack | Ships via |
|---|---|---|---|
| `/` (root) | Office web app (admin) | Next.js 16 App Router, React 19, TS, Prisma 6, Supabase Postgres + Supabase Auth, Tailwind 4, zod, react-hook-form | Vercel |
| `mobile/` | BSMP Driver app (`in.bsmp.driver`) | Expo 54, expo-router, RN, AsyncStorage, NetInfo | Expo EAS |
| `agent/` | WhatsApp sender agent on office PC | Plain Node 20, zero deps, talks to OpenWA (Baileys) | Run manually (Windows .bat) |

`mobile/` and `agent/` are NOT npm workspaces. Never `npm install` them from root. `.vercelignore` excludes `mobile/`. Each has its own README — read it before touching that folder.

## Domain glossary
- **City** — branch. Customer, Route, Vehicle, Product, BusinessProfile, CitySetting carry `cityId`. Everything else inherits city through route/customer.
- **Route** — delivery round with a shift (morning/evening), tied to a Vehicle (required). `isBillingRoute` flag exists.
- **MonthlyRouteCustomerSequence** — the source of truth for which customers are on a route in a month, and their order. Daily Entry, bills, payments, summaries all follow it. Legacy `RouteCustomerAssignment` is being retired — do not build on it.
- **Daily Entry** — `DailyRouteEntry` (route+date) → `DailyRouteEntryLine` (customer) → `DailyRouteEntryLineProduct` (qty). Has vehicle snapshot.
- **Payment** — per customer **+ route** (route-aware). Status PENDING/VERIFIED/CANCELLED. `PaymentBatch` for bulk entry.
- **MonthlyBill** — unique per (customer, route, billingMonth). Status DRAFT → GENERATED → LOCKED (or CANCELLED). Opening + month amount − paid = pending.
- **Reconciliation** — vehicle-wise milk movement: dispatched at evening, delivered across evening+morning routes, returned at morning close → cash sale / difference. `VehicleCycleStock`, `VehicleCashSalePayment`.
- **Archive** — old Daily Entry months exported to storage (S3 client) and deleted; restorable (`src/lib/archive/`).
- **Notifications** — WhatsApp via `NotificationOutbox` queue. Senders: Zoepact (official Meta API, `lib/notifications/zoepact*`) and the office-PC agent (claims via `/api/notifications/claim`, reports via `/report`). Vercel cron hits `/api/cron/notifications` every minute. Consent per customer for delivery/payment updates. Template versions in `WhatsAppTemplateVersion`.
- **Bill link** — `/b/[token]` public page, signed expiring token (`lib/bill-link.ts`).

## Roles (`UserRole`)
- SUPERADMIN — global; cities, users, city switcher (cookie `active-city-id`).
- ADMIN — city-scoped; money-affecting actions (rates, masters, lock/cancel bills, verify payments, business profile, WhatsApp).
- USER — city-scoped; daily ops only (entry, sequence, record payments, view/print bills).
Hiding a nav link (`lib/navigation.ts`) is not a control — every restricted action re-checks role server-side.

## Auth — three separate systems
1. Web admin: Supabase Auth cookies, gated in `src/proxy.ts` (Next 16 "proxy" = old middleware). `getCurrentUser()` maps auth user → `public.User` row (same id).
2. Driver app: vehicle code + PIN (scrypt) → 30-day HS256 JWT with `cityId`. `requireDriver()` in `lib/driver-auth.ts`. Admins can act as a vehicle via `x-vehicle-id` header; writes are audited as the admin.
3. Agent / cron: Bearer shared secrets (`lib/notifications/agent-auth.ts`, `CRON_SECRET`).
New public or Bearer-auth paths must be added to `PUBLIC_PATHS` in `src/proxy.ts`, or they 307 to /login.

## City isolation (critical)
- Always get the city via `getCurrentCityId()` (`lib/current-city.ts`) and put `cityId` in `where` explicitly.
- `lib/prisma.ts` extends Prisma with a backstop that injects `cityId` for Vehicle/Product/Route/Customer/BusinessProfile when the caller forgot. It only narrows, never widens. Do not rely on it as the primary filter.
- Driver/admin-app APIs set city context from the token (`setCityContext`).

## Code layout
- `src/app/<screen>/` — `page.tsx` (server) + `*-screen.tsx` (client UI) + `actions.ts` (server actions). Follow this pattern.
- `src/lib/` — business logic. Pure math lives in `*-math.ts` / small modules with `*.test.ts` beside them; keep logic testable and out of components.
- `src/lib/driver-api-types.ts` — the single request/response contract for `/api/driver/*`. Mobile imports it type-only as `@shared/driver-api-types`. Change both sides together.
- `src/components/admin/` — shared UI kit (AppLayout, DataTable, Dialog, ConfirmDialog, KeyboardForm, FilterBar, etc.). Reuse; Customers screen is the frozen reference pattern for master screens.
- `.claude/skills/ui-polish/` — project UI polish skill.
- `docs/v2-screen-checklist.md` — per-screen status / backlog.
- `prisma/schema.prisma` + `prisma/migrations/` — schema is heavily commented; read the model comments before changing behaviour.

## UI conventions
- Table-first, keyboard-first office UI (Tally-style search, Enter moves to next field, Escape closes).
- Popup (Dialog) create/edit, ConfirmDialog for status toggles — never browser `confirm()`.
- Themeable: 4 themes in `src/lib/theme.ts` (default `warm-light`, plus `refined-dark`, `slate-cool`, `sage`), user-selectable in Settings → Appearance. Use theme tokens (e.g. `text-text-primary`, `bg-sidebar-hover-bg`), never hard-coded colours.
- Screen subtitle lives in the top-bar tooltip (`navigation.ts` `subtitle`), not a page header block.

## Commands
- `npm run dev` (webpack) · `npm run build` · `npm run lint`
- `npm test` (vitest, sequential — some suites hit the real dev DB; Supabase pooler caps connections) · `npm run test:e2e` (Playwright)
- `npm run prisma:migrate:dev -- --name <name>` · `npm run prisma:studio`
- Prod: `npm run prisma:prod:migrate` (uses `.env.production`) — only when explicitly asked.
- Mobile: `cd mobile && npx expo start` · `npm run typecheck`
- Tests for mobile pure logic live in root `tests/unit/` (mobile has no runner).

## Rules for agents
- Next.js 16 differs from training data — check `node_modules/next/dist/docs/` (see top of this file).
- Never read/print/commit `.env*`, `mobile/.env`, `mobile/.build-secrets.local`. Zoepact key sends real WhatsApp messages — never hit production send paths in tests.
- Never run migrations or scripts against production unless explicitly asked.
- Any schema change = new migration in `prisma/migrations/`, never edit an applied one.
- Money and quantity math: add/extend a unit test in the matching `*.test.ts`.
- Keep changes simple; prefer extending existing lib modules over new abstractions.
