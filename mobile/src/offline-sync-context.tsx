import NetInfo from "@react-native-community/netinfo";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AppState } from "react-native";
import { getAllQueued } from "@/offline-queue";
import { retryDelayMs } from "@/refresh-policy";
import { flushOfflineQueue, type SyncResult } from "@/sync";

type OfflineSyncValue = {
  pendingCount: number;
  isOnline: boolean;
  syncing: boolean;
  syncNow: () => Promise<SyncResult | null>;
  refreshPendingCount: () => void;
};

const OfflineSyncContext = createContext<OfflineSyncValue>({
  pendingCount: 0,
  isOnline: true,
  syncing: false,
  syncNow: async () => null,
  refreshPendingCount: () => undefined,
});

// App-wide: tracks how many delivery marks are queued locally (not yet
// confirmed by the server) and auto-flushes on reconnect / app foreground. If
// saves are still waiting after that, it retries on a slowing, jittered schedule
// (retryDelayMs) in case a platform missed those events; with nothing waiting
// there is no timer and no request.
// Screens read pendingCount/isOnline for their own indicators and call
// syncNow() for a manual "sync now" action; the actual replay logic lives in
// src/sync.ts, this just decides WHEN to call it.
export function OfflineSyncProvider({ children }: { children: ReactNode }) {
  const [pendingCount, setPendingCount] = useState(0);
  const [isOnline, setIsOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);

  const refreshPendingCount = useCallback(() => {
    getAllQueued().then((items) => setPendingCount(items.length));
  }, []);

  const syncNow = useCallback(async (): Promise<SyncResult | null> => {
    if (syncingRef.current) {
      return null;
    }
    syncingRef.current = true;
    setSyncing(true);
    try {
      const result = await flushOfflineQueue();
      refreshPendingCount();
      // ONLY permanent rejections interrupt the driver. A save that simply
      // couldn't reach the server stays queued and goes again by itself, so
      // alerting on it was wrong: mid-round on patchy signal it fired
      // repeatedly with a message about connectivity the driver could do
      // nothing about, and it buried the rejections that do need attention.
      // Those still show as a pending count on the run screen.
      if (result.rejected.length > 0) {
        const count = result.rejected.length;
        Alert.alert(
          count === 1 ? "A delivery was rejected" : `${count} deliveries were rejected`,
          `${result.rejected.map((failure) => `• ${failure.error}`).join("\n")}\n\nThese won't be retried — the office needs to fix the cause, then re-enter them.`,
        );
      }
      return result;
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [refreshPendingCount]);

  useEffect(() => {
    refreshPendingCount();

    const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected) && state.isInternetReachable !== false;
      setIsOnline(online);
      if (online) {
        syncNow();
      }
    });

    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        refreshPendingCount();
        syncNow();
      }
    });

    return () => {
      unsubscribeNetInfo();
      appStateSubscription.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fallback in case a NetInfo/AppState event is ever missed on some device: while saves
  // are waiting, try again after 30 s, then 1 m, 2 m, 4 m, then every 5 m, each with a
  // random +/-20% so phones that lost signal together do not retry together. It starts
  // over when the queue empties, and does nothing at all while the queue is empty.
  const hasPending = pendingCount > 0;
  useEffect(() => {
    if (!hasPending) return;
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        await syncNow();
        attempt += 1;
        if (!cancelled) schedule();
      }, retryDelayMs(attempt));
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [hasPending, syncNow]);

  return (
    <OfflineSyncContext.Provider value={{ pendingCount, isOnline, syncing, syncNow, refreshPendingCount }}>
      {children}
    </OfflineSyncContext.Provider>
  );
}

export function useOfflineSync(): OfflineSyncValue {
  return useContext(OfflineSyncContext);
}
