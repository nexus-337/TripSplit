"use client";

import { useCallback, useState } from "react";
import type { TripWorkspaceDTO } from "@/contracts/types";
import { ApiClientError, broadcastTripUpdate } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";

export function useTripMutation() {
  const { workspace, applyWorkspaceUpdate, refreshLatest, notify } =
    useTripWorkspace();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const runMutation = useCallback(
    async <T extends TripWorkspaceDTO | void>(params: {
      key?: string;
      action: () => Promise<T>;
      successMessage?: string | ((result: T) => string);
      errorFallback: string;
      refreshOnConflict?: boolean;
      onSuccess?: (result: T) => void;
    }): Promise<T | null> => {
      const key = params.key ?? "default";
      setBusyKey(key);
      try {
        const result = await params.action();
        if (result && typeof result === "object" && "trip" in result) {
          broadcastTripUpdate(workspace.trip.id, result.trip.eventVersion);
          applyWorkspaceUpdate(result);
        }
        if (params.successMessage) {
          const msg =
            typeof params.successMessage === "function"
              ? params.successMessage(result)
              : params.successMessage;
          if (msg) notify(msg);
        }
        params.onSuccess?.(result);
        return result;
      } catch (err) {
        if (
          params.refreshOnConflict &&
          err instanceof ApiClientError &&
          err.status === 409
        ) {
          await refreshLatest();
          notify(err.message, "info");
        } else {
          notify(
            err instanceof Error ? err.message : params.errorFallback,
            "error",
          );
        }
        return null;
      } finally {
        setBusyKey((cur) => (cur === key ? null : cur));
      }
    },
    [workspace.trip.id, applyWorkspaceUpdate, refreshLatest, notify],
  );

  return {
    busy: busyKey !== null,
    busyKey,
    runMutation,
  };
}
