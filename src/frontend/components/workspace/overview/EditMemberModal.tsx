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

function EditMemberForm({
  member,
  stopNameById,
  onClose,
  onRequestLeave,
}: {
  member: TripMemberDTO;
  stopNameById: Map<string, string>;
  onClose: () => void;
  onRequestLeave: (target: TripMemberDTO) => void;
}) {
  const { workspace, permissions, notify } = useTripWorkspace();
  const { trip, stops, currentMember } = workspace;
  const { busy, runMutation } = useTripMutation();

  const [memberName, setMemberName] = useState(member.displayName);
  const [memberUpi, setMemberUpi] = useState(member.upiId ?? "");
  const [memberRole, setMemberRole] = useState<"ADMIN" | "MEMBER">(member.role);
  const [memberStatus, setMemberStatus] = useState<"ACTIVE" | "LEFT">(
    member.status,
  );
  const [memberJoinedAt, setMemberJoinedAt] = useState(() =>
    formatDateTimeInputInZone(member.joinedAt, trip.timezone),
  );
  const [memberLeftAt, setMemberLeftAt] = useState(() =>
    formatDateTimeInputInZone(member.leftAt, trip.timezone),
  );
  const [memberEntryStopId, setMemberEntryStopId] = useState(
    () => member.entryStopId ?? "",
  );
  const [memberExitStopId, setMemberExitStopId] = useState(
    () => member.exitStopId ?? "",
  );

  function syncTimestampFromStop(stopId: string, which: "entry" | "exit") {
    const stop = stops.find((s) => s.id === stopId);
    if (!stop) return;
    if (which === "entry" && stop.arrivalAt) {
      setMemberJoinedAt(
        formatDateTimeInputInZone(stop.arrivalAt, trip.timezone),
      );
      notify(`Synced join time to ${stop.name} arrival`);
    } else if (which === "exit" && (stop.departureAt || stop.arrivalAt)) {
      setMemberLeftAt(
        formatDateTimeInputInZone(
          stop.departureAt ?? stop.arrivalAt,
          trip.timezone,
        ),
      );
      notify(`Synced exit time to ${stop.name} schedule`);
    }
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const payload: Parameters<typeof apiClient.updateMember>[2] = {
      displayName: memberName,
      upiId: memberUpi.trim() || null,
    };

    if (permissions.canManageMembers) {
      if (!member.isCreator) {
        payload.role = memberRole;
        payload.status = memberStatus;
      }
      try {
        if (memberJoinedAt) {
          payload.joinedAt = zonedDateTimeInputToUtcIso(
            memberJoinedAt,
            trip.timezone,
          );
        }
        payload.leftAt =
          (member.isCreator ? "ACTIVE" : memberStatus) === "LEFT"
            ? memberLeftAt
              ? zonedDateTimeInputToUtcIso(memberLeftAt, trip.timezone)
              : new Date().toISOString()
            : null;
      } catch {
        notify("Please enter valid join and leave timestamps.", "error");
        return;
      }
      payload.entryStopId = memberEntryStopId || null;
      payload.exitStopId = memberExitStopId || null;
    }

    void runMutation({
      action: () => apiClient.updateMember(trip.id, member.id, payload),
      successMessage: "Member updated",
      errorFallback: "Could not update member",
      onSuccess: onClose,
    });
  }

  const selectedEntryStopObj = memberEntryStopId
    ? stops.find((s) => s.id === memberEntryStopId)
    : null;
  const selectedExitStopObj = memberExitStopId
    ? stops.find((s) => s.id === memberExitStopId)
    : null;

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
          Display Name
        </label>
        <Input
          required
          value={memberName}
          onChange={(e) => setMemberName(e.target.value)}
        />
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
          UPI ID (for INR QR &amp; deep-link payouts)
        </label>
        <Input
          placeholder="e.g. name@okaxis"
          value={memberUpi}
          onChange={(e) => setMemberUpi(e.target.value)}
        />
      </div>

      {permissions.isEffectiveAdmin && !permissions.canManageMembers && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          Trip is closed. Reopen the trip to edit member roles, status, or stop
          participation bounds; display name and UPI ID remain editable.
        </div>
      )}

      {permissions.canManageMembers && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Role
              </label>
              <Select
                disabled={member.isCreator}
                value={memberRole}
                onChange={(e) =>
                  setMemberRole(e.target.value as "ADMIN" | "MEMBER")
                }
              >
                <option value="MEMBER">Member</option>
                <option value="ADMIN">Trip Admin</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Participation Status
              </label>
              <Select
                disabled={member.isCreator}
                value={memberStatus}
                onChange={(e) =>
                  setMemberStatus(e.target.value as "ACTIVE" | "LEFT")
                }
              >
                <option value="ACTIVE">Active</option>
                <option value="LEFT">Left Early / Inactive</option>
              </Select>
            </div>
          </div>

          {member.isCreator && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              The Trip Creator is permanently an active Admin and cannot be
              demoted or marked Left.
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2 border-t border-[var(--border-subtle)] pt-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Joins Route At Stop (opt.)
              </label>
              <Select
                value={memberEntryStopId}
                onChange={(e) => setMemberEntryStopId(e.target.value)}
              >
                <option value="">From Start (All Stops)</option>
                {stops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.orderIndex + 1}. {stopNameById.get(s.id)}
                  </option>
                ))}
              </Select>
              {selectedEntryStopObj?.arrivalAt && (
                <button
                  type="button"
                  onClick={() =>
                    syncTimestampFromStop(selectedEntryStopObj.id, "entry")
                  }
                  className="mt-1 text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  Sync join time to {selectedEntryStopObj.name} arrival
                </button>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Exits Route At Stop (opt.)
              </label>
              <Select
                value={memberExitStopId}
                onChange={(e) => setMemberExitStopId(e.target.value)}
              >
                <option value="">Through Final Stop</option>
                {stops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.orderIndex + 1}. {stopNameById.get(s.id)}
                  </option>
                ))}
              </Select>
              {selectedExitStopObj &&
                (selectedExitStopObj.departureAt ||
                  selectedExitStopObj.arrivalAt) && (
                  <button
                    type="button"
                    onClick={() =>
                      syncTimestampFromStop(selectedExitStopObj.id, "exit")
                    }
                    className="mt-1 text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    Sync exit time to {selectedExitStopObj.name} schedule
                  </button>
                )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Joined Date &amp; Time ({trip.timezone})
              </label>
              <Input
                type="datetime-local"
                value={memberJoinedAt}
                onChange={(e) => setMemberJoinedAt(e.target.value)}
              />
            </div>
            {memberStatus === "LEFT" && (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                  Left Date &amp; Time ({trip.timezone})
                </label>
                <Input
                  type="datetime-local"
                  value={memberLeftAt}
                  onChange={(e) => setMemberLeftAt(e.target.value)}
                />
              </div>
            )}
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div>
          {member.id === currentMember?.id && permissions.canLeaveSelf && (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                onClose();
                onRequestLeave(member);
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              Leave Trip Early
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function EditMemberModal({
  member,
  stopNameById,
  onClose,
  onRequestLeave,
}: {
  member: TripMemberDTO | null;
  stopNameById: Map<string, string>;
  onClose: () => void;
  onRequestLeave: (target: TripMemberDTO) => void;
}) {
  const { permissions } = useTripWorkspace();

  return (
    <Modal
      open={Boolean(member)}
      onClose={onClose}
      title={`Manage ${member?.displayName ?? "Member"}`}
      subtitle={
        permissions.canManageMembers
          ? "Adjust role, stop participation bounds, or join/leave timestamps."
          : "Update display name or UPI ID."
      }
    >
      {member && (
        <EditMemberForm
          key={member.id}
          member={member}
          stopNameById={stopNameById}
          onClose={onClose}
          onRequestLeave={onRequestLeave}
        />
      )}
    </Modal>
  );
}
