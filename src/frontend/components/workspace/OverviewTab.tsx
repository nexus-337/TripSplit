"use client";

import { useMemo, useState } from "react";
import type { TripMemberDTO } from "@/contracts/types";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { ActivityFeedCard } from "./overview/ActivityFeedCard";
import { EditMemberModal } from "./overview/EditMemberModal";
import { GroupBalancesList } from "./overview/GroupBalancesList";
import { InviteActionsStrip } from "./overview/InviteActionsStrip";
import { LeaveTripModal } from "./overview/LeaveTripModal";
import { OverviewKpiGrid } from "./overview/OverviewKpiGrid";
import { TripSettingsModal } from "./overview/TripSettingsModal";

export function OverviewTab({
  onOpenSettlement,
}: {
  onOpenSettlement: () => void;
}) {
  const { workspace } = useTripWorkspace();
  const { trip, stops } = workspace;

  const stopNameById = useMemo(
    () =>
      new Map(
        stops.map((s) => [
          s.id,
          trip.tripType === "ROUND_TRIP"
            ? `${s.name} (${s.legPhase === "RETURN" ? "Return" : "Outbound"})`
            : s.name,
        ]),
      ),
    [stops, trip.tripType],
  );

  const [editingMember, setEditingMember] = useState<TripMemberDTO | null>(null);
  const [leavingTarget, setLeavingTarget] = useState<TripMemberDTO | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="space-y-6">
      <OverviewKpiGrid />

      <InviteActionsStrip
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenSettlement={onOpenSettlement}
      />

      <div className="grid gap-6 lg:grid-cols-[1.35fr_0.85fr]">
        <GroupBalancesList
          stopNameById={stopNameById}
          onEditMember={setEditingMember}
          onLeaveMember={setLeavingTarget}
        />
        <ActivityFeedCard />
      </div>

      <EditMemberModal
        member={editingMember}
        stopNameById={stopNameById}
        onClose={() => setEditingMember(null)}
        onRequestLeave={setLeavingTarget}
      />

      <LeaveTripModal
        target={leavingTarget}
        stopNameById={stopNameById}
        onClose={() => setLeavingTarget(null)}
      />

      <TripSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
