"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import type { TripMemberDTO } from "@/contracts/types";
import {
  formatDateTimeInputInZone,
  zonedDateTimeInputToUtcIso,
} from "@/domain/eligibility";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { Button, Input, Modal, Select } from "../../ui/Primitives";

function LeaveTripForm({
  target,
  stopNameById,
  onClose,
}: {
  target: TripMemberDTO;
  stopNameById: Map<string, string>;
  onClose: () => void;
}) {
  const { workspace, notify } = useTripWorkspace();
  const { trip, stops, currentMember } = workspace;
  const { busy, runMutation } = useTripMutation();

  const [leaveDateTime, setLeaveDateTime] = useState(() =>
    formatDateTimeInputInZone(new Date(), trip.timezone),
  );
  const [leaveExitStopId, setLeaveExitStopId] = useState(
    () => target.exitStopId ?? "",
  );

  function handleConfirmLeave(e: React.FormEvent) {
    e.preventDefault();
    const wasSelf = target.id === currentMember?.id;
    const targetName = target.displayName;

    let leftAtIso: string;
    try {
      leftAtIso = leaveDateTime
        ? zonedDateTimeInputToUtcIso(leaveDateTime, trip.timezone)
        : new Date().toISOString();
    } catch {
      notify("Please enter a valid leave date and time.", "error");
      return;
    }

    void runMutation({
      action: () =>
        apiClient.updateMember(trip.id, target.id, {
          status: "LEFT",
          leftAt: leftAtIso,
          exitStopId: leaveExitStopId || null,
        }),
      successMessage: wasSelf
        ? "You have left the trip early. Future expenses won't include you."
        : `${targetName} marked as left.`,
      errorFallback: "Could not update leave status",
      onSuccess: onClose,
    });
  }

  const syncedStop = leaveExitStopId
    ? stops.find((s) => s.id === leaveExitStopId)
    : null;

  return (
    <form onSubmit={handleConfirmLeave} className="space-y-4">
      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
          Exits Route At Stop (optional)
        </label>
        <Select
          value={leaveExitStopId}
          onChange={(e) => setLeaveExitStopId(e.target.value)}
        >
          <option value="">Leave Immediately (by timestamp only)</option>
          {stops.map((s) => (
            <option key={s.id} value={s.id}>
              {s.orderIndex + 1}. {stopNameById.get(s.id)}
            </option>
          ))}
        </Select>
        {syncedStop && (syncedStop.departureAt || syncedStop.arrivalAt) && (
          <button
            type="button"
            onClick={() =>
              setLeaveDateTime(
                formatDateTimeInputInZone(
                  syncedStop.departureAt ?? syncedStop.arrivalAt,
                  trip.timezone,
                ),
              )
            }
            className="mt-1 text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
          >
            Sync leave time to {syncedStop.name} schedule
          </button>
        )}
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
          Leave Date &amp; Time ({trip.timezone})
        </label>
        <Input
          type="datetime-local"
          required
          value={leaveDateTime}
          onChange={(e) => setLeaveDateTime(e.target.value)}
        />
      </div>

      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-800 dark:text-amber-200">
        Past expenses and existing shares stay untouched so everyone can settle
        balances cleanly.
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="danger" disabled={busy}>
          <LogOut className="h-3.5 w-3.5" />
          {busy
            ? "Updating..."
            : target.id === currentMember?.id
              ? "Confirm Leave Trip"
              : "Mark as Left"}
        </Button>
      </div>
    </form>
  );
}

export function LeaveTripModal({
  target,
  stopNameById,
  onClose,
}: {
  target: TripMemberDTO | null;
  stopNameById: Map<string, string>;
  onClose: () => void;
}) {
  const { workspace } = useTripWorkspace();
  const { currentMember } = workspace;

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={
        target?.id === currentMember?.id
          ? "Leave Trip Early"
          : `Mark ${target?.displayName ?? "Member"} as Left`
      }
      subtitle="Any expenses incurred after the leave time or exit stop will automatically exclude them."
    >
      {target && (
        <LeaveTripForm
          key={target.id}
          target={target}
          stopNameById={stopNameById}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}
