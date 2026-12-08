"use client";

import { useEffect, type MutableRefObject } from "react";
import { apiClient, ApiClientError } from "@/frontend/lib/api-client";

/**
 * Coordinates multi-tab `BroadcastChannel` notifications and visibility-aware
 * adaptive delta polling against `/api/trips/[id]/sync`.
 */
export function useWorkspaceSync(params: {
  tripId: string;
  enabled: boolean;
  eventVersionRef: MutableRefObject<number>;
  lastActivityAtRef: MutableRefObject<number>;
  onSyncDetected: () => Promise<void>;
  onAuthLost?: () => void;
}) {
  const {
    tripId,
    enabled,
    eventVersionRef,
    lastActivityAtRef,
    onSyncDetected,
    onAuthLost,
  } = params;

  useEffect(() => {
    const bump = () => {
      lastActivityAtRef.current = Date.now();
    };
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    return () => {
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, [lastActivityAtRef]);

  useEffect(() => {
    if (!enabled) return;

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(`tripsplit:${tripId}`);
      channel.onmessage = (event) => {
        if (
          event.data?.type === "TRIP_UPDATED" &&
          Number(event.data?.eventVersion) > eventVersionRef.current
        ) {
          void onSyncDetected();
        }
      };
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let generation = 0;
    let syncInFlight = false;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const runSync = async () => {
      if (cancelled || syncInFlight) return;
      syncInFlight = true;
      try {
        const sync = await apiClient.syncCheck(tripId, eventVersionRef.current);
        if (!cancelled && sync.changed) {
          await onSyncDetected();
        }
      } catch (err) {
        if (
          !cancelled &&
          err instanceof ApiClientError &&
          (err.status === 401 || err.status === 403)
        ) {
          cancelled = true;
          clearTimer();
          onAuthLost?.();
        }
        // Ignore transient network poll failures
      } finally {
        syncInFlight = false;
      }
    };

    const scheduleNext = (expectedGen: number) => {
      if (cancelled || expectedGen !== generation) return;
      if (document.visibilityState === "hidden") return;
      clearTimer();
      const idleMs = Date.now() - lastActivityAtRef.current;
      const delay = idleMs > 60_000 ? 15_000 : 5_000;
      timer = setTimeout(async () => {
        timer = null;
        if (
          cancelled ||
          expectedGen !== generation ||
          document.visibilityState === "hidden"
        ) {
          return;
        }
        await runSync();
        scheduleNext(expectedGen);
      }, delay);
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        generation += 1;
        const myGen = generation;
        clearTimer();
        void runSync();
        scheduleNext(myGen);
      } else {
        generation += 1;
        clearTimer();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    scheduleNext(generation);

    return () => {
      cancelled = true;
      generation += 1;
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      channel?.close();
    };
  }, [
    tripId,
    enabled,
    eventVersionRef,
    lastActivityAtRef,
    onSyncDetected,
    onAuthLost,
  ]);
}
