// When the driver app should ask the server for fresh data. Plain functions with no React
// Native imports, so they can be tested (tests/unit/refresh-policy.test.ts).
//
// The app used to ask on 60-second timers, five of them, and phones that open the app
// together asked together, so the server got a burst every minute and nothing in between
// (the "herd" that made the November 2026 database outage worse). It now asks only when
// the driver does something: opens a screen, returns to the app, pulls down, or saves.

// A screen reopened within this long reuses what it already has, so flicking between tabs
// does not send a request each time.
export const DEFAULT_MIN_REFRESH_MS = 20_000;

export function shouldRefetch(lastAt: number | null, now: number, minIntervalMs: number): boolean {
  return lastAt === null || now - lastAt >= minIntervalMs;
}

// Saved deliveries that could not be uploaded are retried while any are waiting, slowing
// down each time (30 s, 1 m, 2 m, 4 m, then 5 m) with a random +/-20% so phones that lost
// signal together do not retry together. Nothing runs when nothing is waiting.
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;

export function retryDelayMs(attempt: number, random: number = Math.random()): number {
  const base = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attempt), RETRY_MAX_MS);
  return Math.round(base * (0.8 + random * 0.4));
}

// The stock/cash cycle changes at 16:00 India time (see stockWindow in
// src/lib/driver-stock-rules.ts). A screen left open across that moment needs to refresh
// once then, which is one timer to the next 16:00 IST, not a poll.
const SWITCH_HOUR_UTC = 10; // 16:00 IST
const SWITCH_MINUTE_UTC = 30;

export function msUntilNextCycleSwitch(now: Date): number {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), SWITCH_HOUR_UTC, SWITCH_MINUTE_UTC);
  const next = today > now.getTime() ? today : today + 24 * 60 * 60 * 1000;
  return next - now.getTime();
}
