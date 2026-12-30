import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";
import { DEFAULT_MIN_REFRESH_MS, shouldRefetch } from "@/refresh-policy";

// Loads a screen's data when the driver comes to it, instead of on a timer: when the screen
// gains focus (including a tab being switched back to) and when the app returns to the
// foreground while that screen is showing. A phone nobody is using sends nothing.
//
//  - minIntervalMs: a screen reopened sooner than this reuses what it has. Money screens
//    (dues, collecting, expected cash) pass 0 so they ALWAYS read fresh when shown — a stale
//    amount there is how a payment gets collected twice.
//  - skipFirst: don't load on the very first focus, for a screen that already loads itself
//    on mount.
export function useRefreshOnFocus(
  load: () => void | Promise<unknown>,
  options: { minIntervalMs?: number; skipFirst?: boolean } = {},
) {
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_REFRESH_MS;
  const skipFirst = options.skipFirst ?? false;
  const lastRun = useRef<number | null>(null);
  const focused = useRef(false);
  const loadRef = useRef(load);
  // Always call the latest `load`, without making it a dependency that re-runs the focus effect.
  useEffect(() => {
    loadRef.current = load;
  });

  const run = useCallback(() => {
    const now = Date.now();
    if (!shouldRefetch(lastRun.current, now, minIntervalMs)) return;
    lastRun.current = now;
    void loadRef.current();
  }, [minIntervalMs]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      if (skipFirst && lastRun.current === null) {
        // Count the mount as the first load, so the next focus applies the interval.
        lastRun.current = Date.now();
      } else {
        run();
      }
      return () => {
        focused.current = false;
      };
    }, [run, skipFirst]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && focused.current) run();
    });
    return () => subscription.remove();
  }, [run]);
}
