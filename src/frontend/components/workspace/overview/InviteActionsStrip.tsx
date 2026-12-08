"use client";

import { Check, Copy, Lock, Settings, Unlock, Users } from "lucide-react";
import { useCopyToClipboard } from "@/frontend/hooks/useCopyToClipboard";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { Button, Card } from "../../ui/Primitives";

export function InviteActionsStrip({
  onOpenSettings,
  onOpenSettlement,
}: {
  onOpenSettings: () => void;
  onOpenSettlement: () => void;
}) {
  const { workspace, permissions, notify } = useTripWorkspace();
  const { trip } = workspace;
  const { copied, copy } = useCopyToClipboard(2000);
  const { busy, runMutation } = useTripMutation();

  const inviteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/join/${trip.inviteCode}`
      : `/join/${trip.inviteCode}`;

  function handleCopyInvite() {
    void copy(inviteUrl, {
      onFallback: () => notify(`Invite code: ${trip.inviteCode}`),
    });
  }

  function handleToggleTripStatus() {
    void runMutation({
      action: () =>
        trip.status === "ACTIVE"
          ? apiClient.closeTrip(trip.id)
          : apiClient.reopenTrip(trip.id),
      successMessage: (next) =>
        next.trip.status === "CLOSED"
          ? "Trip closed — final settlement generated!"
          : "Trip reopened for editing.",
      errorFallback: "Failed to update trip status",
      onSuccess: (next) => {
        if (next.trip.status === "CLOSED") {
          onOpenSettlement();
        }
      },
    });
  }

  return (
    <Card className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-xs font-semibold flex items-center gap-1.5">
          <Users className="h-4 w-4 text-cyan-400" />
          Invite Group Members
        </div>
        <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
          Code{" "}
          <span className="font-mono-num text-cyan-600 dark:text-cyan-400 font-semibold">
            {trip.inviteCode}
          </span>{" "}
          · {inviteUrl}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <Button size="sm" variant="secondary" onClick={handleCopyInvite}>
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              Copied Link
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy Invite Link
            </>
          )}
        </Button>
        {permissions.canToggleTripStatus && (
          <>
            {permissions.canEditTripSettings && (
              <Button size="sm" variant="secondary" onClick={onOpenSettings}>
                <Settings className="h-3.5 w-3.5" />
                Trip Settings
              </Button>
            )}
            <Button
              size="sm"
              variant={trip.status === "ACTIVE" ? "emerald" : "secondary"}
              onClick={handleToggleTripStatus}
              disabled={busy}
            >
              {trip.status === "ACTIVE" ? (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  {busy ? "Closing..." : "Close Trip & Settle"}
                </>
              ) : (
                <>
                  <Unlock className="h-3.5 w-3.5" />
                  {busy ? "Reopening..." : "Reopen Trip"}
                </>
              )}
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}
