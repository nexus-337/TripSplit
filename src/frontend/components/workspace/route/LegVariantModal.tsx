"use client";

import { useState } from "react";
import { Users } from "lucide-react";
import {
  TRAVEL_MODES,
  type RouteLegDTO,
  type RouteLegVariantDTO,
  type TravelMode,
} from "@/contracts/types";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { TRAVEL_MODE_META } from "../../TravelModeBadge";
import { Button, Input, Modal, Select } from "../../ui/Primitives";

function LegVariantForm({
  leg,
  variant,
  onClose,
}: {
  leg: RouteLegDTO;
  variant?: RouteLegVariantDTO;
  onClose: () => void;
}) {
  const { workspace, notify } = useTripWorkspace();
  const { trip, members } = workspace;
  const { busy, runMutation } = useTripMutation();

  const [label, setLabel] = useState(() => variant?.label ?? "");
  const [mode, setMode] = useState<TravelMode>(
    () => variant?.travelMode ?? "FLIGHT",
  );
  const [selectedMembers, setSelectedMembers] = useState<Record<string, boolean>>(
    () => {
      const sel: Record<string, boolean> = {};
      for (const m of members) {
        sel[m.id] = variant ? variant.memberIds.includes(m.id) : false;
      }
      return sel;
    },
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const memberIds = Object.entries(selectedMembers)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    if (memberIds.length === 0) {
      notify("Select at least one traveller for this parallel mode", "error");
      return;
    }

    await runMutation({
      key: "save-variant",
      action: () =>
        apiClient.upsertLegVariant(trip.id, leg.id, {
          expectedRouteVersion: trip.routeVersion,
          variantId: variant?.id,
          label: label || TRAVEL_MODE_META[mode].label,
          travelMode: mode,
          memberIds,
        }),
      successMessage: "Parallel travel mode saved",
      errorFallback: "Could not save parallel mode",
      refreshOnConflict: true,
      onSuccess: onClose,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Label
          </label>
          <Input
            required
            placeholder="e.g. Morning Flight, Solo Bike"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Travel Mode
          </label>
          <Select
            value={mode}
            onChange={(e) => setMode(e.target.value as TravelMode)}
          >
            {TRAVEL_MODES.map((m) => (
              <option key={m} value={m}>
                {TRAVEL_MODE_META[m].label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
          <Users className="inline h-3.5 w-3.5 mr-1 text-cyan-500 dark:text-cyan-400" />
          Who is taking this option?
        </label>
        <div className="grid grid-cols-2 gap-2">
          {members.map((m) => (
            <label
              key={m.id}
              className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(selectedMembers[m.id])}
                onChange={(e) =>
                  setSelectedMembers((prev) => ({
                    ...prev,
                    [m.id]: e.target.checked,
                  }))
                }
                className="h-4 w-4 accent-cyan-500"
              />
              <span>{m.displayName}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving..." : "Save Parallel Mode"}
        </Button>
      </div>
    </form>
  );
}

export function LegVariantModal({
  target,
  onClose,
}: {
  target: { leg: RouteLegDTO; variant?: RouteLegVariantDTO } | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title="Parallel Travel Mode (Independent Travellers)"
      subtitle="Specify members travelling by a different mode on this leg."
    >
      {target && (
        <LegVariantForm
          key={`${target.leg.id}-${target.variant?.id ?? "new"}`}
          leg={target.leg}
          variant={target.variant}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}
