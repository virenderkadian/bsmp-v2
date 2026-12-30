import { describe, expect, it } from "vitest";
import { DEFAULT_MIN_REFRESH_MS, msUntilNextCycleSwitch, retryDelayMs, shouldRefetch } from "../../mobile/src/refresh-policy";

describe("shouldRefetch", () => {
  it("always loads the first time", () => {
    expect(shouldRefetch(null, 1_000, DEFAULT_MIN_REFRESH_MS)).toBe(true);
  });

  it("reuses what a screen has for a short while, then refreshes", () => {
    expect(shouldRefetch(1_000, 1_000 + DEFAULT_MIN_REFRESH_MS - 1, DEFAULT_MIN_REFRESH_MS)).toBe(false);
    expect(shouldRefetch(1_000, 1_000 + DEFAULT_MIN_REFRESH_MS, DEFAULT_MIN_REFRESH_MS)).toBe(true);
  });

  it("a money screen (interval 0) always reads fresh when shown", () => {
    expect(shouldRefetch(5_000, 5_000, 0)).toBe(true);
    expect(shouldRefetch(5_000, 5_001, 0)).toBe(true);
  });
});

describe("retryDelayMs", () => {
  it("backs off 30 s, 1 m, 2 m, 4 m and then stays at 5 m", () => {
    const middle = 0.5; // no jitter
    expect([0, 1, 2, 3, 4, 5, 9].map((attempt) => retryDelayMs(attempt, middle))).toEqual([30_000, 60_000, 120_000, 240_000, 300_000, 300_000, 300_000]);
  });

  it("spreads phones out by up to 20% either way", () => {
    expect(retryDelayMs(0, 0)).toBe(24_000);
    expect(retryDelayMs(0, 1)).toBe(36_000);
    expect(retryDelayMs(4, 0)).toBe(240_000);
    expect(retryDelayMs(4, 1)).toBe(360_000);
  });

  it("treats a negative attempt as the first", () => {
    expect(retryDelayMs(-3, 0.5)).toBe(30_000);
  });
});

describe("msUntilNextCycleSwitch (16:00 India time = 10:30 UTC)", () => {
  const hours = (ms: number) => ms / 3_600_000;

  it("counts down to 16:00 IST today", () => {
    // 09:30 IST is 04:00 UTC: 6.5 hours to go.
    expect(hours(msUntilNextCycleSwitch(new Date("2026-11-21T04:00:00Z")))).toBe(6.5);
  });

  it("rolls to tomorrow once 16:00 IST has passed, and exactly at 16:00", () => {
    // 17:30 IST is 12:00 UTC: 22.5 hours to tomorrow's switch.
    expect(hours(msUntilNextCycleSwitch(new Date("2026-11-21T12:00:00Z")))).toBe(22.5);
    expect(hours(msUntilNextCycleSwitch(new Date("2026-11-21T10:30:00Z")))).toBe(24);
  });

  it("always waits a positive time, never more than a day", () => {
    for (let minute = 0; minute < 24 * 60; minute += 37) {
      const ms = msUntilNextCycleSwitch(new Date(Date.UTC(2026, 10, 21, 0, minute)));
      expect(ms).toBeGreaterThan(0);
      expect(ms).toBeLessThanOrEqual(24 * 3_600_000);
    }
  });
});
