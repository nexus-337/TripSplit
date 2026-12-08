"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { TripWorkspaceDTO } from "@/contracts/types";
import type { EvaluatedTripPermissions } from "@/domain/permissions";

export type WorkspaceUpdater =
  | TripWorkspaceDTO
  | ((prev: TripWorkspaceDTO) => TripWorkspaceDTO);

export interface TripWorkspaceContextValue {
  workspace: TripWorkspaceDTO;
  permissions: EvaluatedTripPermissions;
  applyWorkspaceUpdate: (next: WorkspaceUpdater) => void;
  refreshLatest: () => Promise<void>;
  notify: (message: string, tone?: "info" | "error") => void;
}

const TripWorkspaceContext = createContext<TripWorkspaceContextValue | null>(null);

export function TripWorkspaceProvider({
  value,
  children,
}: {
  value: TripWorkspaceContextValue;
  children: ReactNode;
}) {
  return (
    <TripWorkspaceContext.Provider value={value}>
      {children}
    </TripWorkspaceContext.Provider>
  );
}

export function useTripWorkspace(): TripWorkspaceContextValue {
  const ctx = useContext(TripWorkspaceContext);
  if (!ctx) {
    throw new Error("useTripWorkspace must be used inside TripWorkspaceProvider");
  }
  return ctx;
}
