"use client";

import { useState } from "react";
import { TRAVEL_MODES, type RouteStopDTO, type TravelMode } from "@/contracts/types";
import { TRAVEL_MODE_META } from "../../TravelModeBadge";
import { Button, Modal, Select } from "../../ui/Primitives";

function DeleteStopBody({
  stop,
  busy,
  onClose,
  onConfirm,
}: {
  stop: RouteStopDTO;
  busy: boolean;
  onClose: () => void;
  onConfirm: (bridgedMode: TravelMode) => void;
}) {
  const [bridgedMode, setBridgedMode] = useState<TravelMode>("CAR");
  const showBridgeSelect =
    stop.stopRole === "INTERMEDIATE" || stop.stopRole === "RETURN_STOP";

  return (
    <div className="space-y-4">
      {showBridgeSelect && (
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Travel Mode for Bridged Direct Leg
          </label>
          <Select
            value={bridgedMode}
            onChange={(e) => setBridgedMode(e.target.value as TravelMode)}
          >
            {TRAVEL_MODES.map((m) => (
              <option key={m} value={m}>
                {TRAVEL_MODE_META[m].label}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="danger"
          onClick={() => onConfirm(bridgedMode)}
          disabled={busy}
        >
          {busy ? "Removing..." : "Remove Stop"}
        </Button>
      </div>
    </div>
  );
}

export function DeleteStopModal({
  stop,
  busy,
  onClose,
  onConfirm,
}: {
  stop: RouteStopDTO | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: (stop: RouteStopDTO, bridgedMode: TravelMode) => void;
}) {
  return (
    <Modal
      open={Boolean(stop)}
      onClose={onClose}
      title={`Remove "${stop?.name}"?`}
      subtitle="Expenses tagged to this stop stay intact."
    >
      {stop && (
        <DeleteStopBody
          key={stop.id}
          stop={stop}
          busy={busy}
          onClose={onClose}
          onConfirm={(mode) => onConfirm(stop, mode)}
        />
      )}
    </Modal>
  );
}
