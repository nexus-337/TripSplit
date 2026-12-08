"use client";

import { useState } from "react";
import {
  TRAVEL_MODES,
  type LegPhase,
  type RouteStopDTO,
  type TravelMode,
} from "@/contracts/types";
import {
  formatDateTimeInputInZone,
  zonedDateTimeInputToUtcIso,
} from "@/domain/eligibility";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { PlaceAutocompleteInput } from "../../places/PlaceAutocompleteInput";
import { TRAVEL_MODE_META } from "../../TravelModeBadge";
import { Button, Input, Modal, Select } from "../../ui/Primitives";

export type StopModalState =
  | { kind: "closed" }
  | { kind: "add"; insertAfterStopId?: string; phase: LegPhase }
  | { kind: "edit"; stop: RouteStopDTO };

function StopFormBody({
  state,
  onClose,
}: {
  state: Exclude<StopModalState, { kind: "closed" }>;
  onClose: () => void;
}) {
  const { workspace, notify } = useTripWorkspace();
  const { trip, stops } = workspace;
  const { busy, runMutation } = useTripMutation();

  const isEdit = state.kind === "edit";
  const editingStop = isEdit ? state.stop : null;
  const insertAfterStopId = !isEdit ? state.insertAfterStopId : undefined;
  const afterStopObj = insertAfterStopId
    ? stops.find((s) => s.id === insertAfterStopId)
    : null;
  const insertIsBetween = Boolean(afterStopObj) || trip.tripType === "ROUND_TRIP";

  const [name, setName] = useState(() => editingStop?.name ?? "");
  const [coords, setCoords] = useState<{ lat: number | null; lng: number | null }>(
    () =>
      editingStop
        ? { lat: editingStop.lat, lng: editingStop.lng }
        : { lat: null, lng: null },
  );
  const [phase, setPhase] = useState<LegPhase>(() =>
    !isEdit ? state.phase : "OUTBOUND",
  );
  const [incomingMode, setIncomingMode] = useState<TravelMode>("CAR");
  const [outgoingMode, setOutgoingMode] = useState<TravelMode>("CAR");
  const [arrival, setArrival] = useState(() =>
    editingStop
      ? formatDateTimeInputInZone(editingStop.arrivalAt, trip.timezone)
      : "",
  );
  const [departure, setDeparture] = useState(() =>
    editingStop
      ? formatDateTimeInputInZone(editingStop.departureAt, trip.timezone)
      : "",
  );
  const [duration, setDuration] = useState(() =>
    editingStop?.durationMinutes != null
      ? String(editingStop.durationMinutes)
      : "",
  );
  const [notes, setNotes] = useState(() => editingStop?.notes ?? "");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    let arrivalIso: string | null = null;
    let departureIso: string | null = null;
    try {
      arrivalIso = arrival
        ? zonedDateTimeInputToUtcIso(arrival, trip.timezone)
        : null;
      departureIso = departure
        ? zonedDateTimeInputToUtcIso(departure, trip.timezone)
        : null;
    } catch {
      notify("Please enter valid arrival and departure date/time values.", "error");
      return;
    }

    if (
      arrivalIso &&
      departureIso &&
      new Date(departureIso).getTime() < new Date(arrivalIso).getTime()
    ) {
      notify("Departure time cannot be earlier than arrival time.", "error");
      return;
    }

    let durationMinutes: number | null = null;
    if (duration.trim()) {
      const parsedDuration = Number(duration.trim());
      if (!Number.isInteger(parsedDuration) || parsedDuration < 0) {
        notify("Duration must be a whole number of minutes (0 or greater).", "error");
        return;
      }
      durationMinutes = parsedDuration;
    }
    const cleanNotes = notes.trim() || null;

    if (editingStop) {
      await runMutation({
        key: "save-stop",
        action: () =>
          apiClient.updateStop(trip.id, editingStop.id, {
            expectedVersion: editingStop.version,
            name,
            arrivalAt: arrivalIso,
            departureAt: departureIso,
            durationMinutes,
            notes: cleanNotes,
            lat: coords.lat,
            lng: coords.lng,
          }),
        successMessage: `Updated "${name}"`,
        errorFallback: "Failed to update stop",
        refreshOnConflict: true,
        onSuccess: onClose,
      });
      return;
    }

    await runMutation({
      key: "save-stop",
      action: () =>
        apiClient.addStop(trip.id, {
          name,
          insertAfterStopId,
          legPhase: phase,
          expectedRouteVersion: trip.routeVersion,
          incomingTravelMode: incomingMode,
          outgoingTravelMode: outgoingMode,
          arrivalAt: arrivalIso,
          departureAt: departureIso,
          durationMinutes,
          notes: cleanNotes,
          lat: coords.lat,
          lng: coords.lng,
        }),
      successMessage: `Added stop "${name}"`,
      errorFallback: "Failed to add stop",
      refreshOnConflict: true,
      onSuccess: onClose,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {!isEdit && !afterStopObj && trip.tripType === "ROUND_TRIP" && (
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Add to Which Journey Phase?
          </label>
          <Select
            value={phase}
            onChange={(e) => setPhase(e.target.value as LegPhase)}
          >
            <option value="OUTBOUND">Outbound (before Destination)</option>
            <option value="RETURN">Return (different return route stop)</option>
          </Select>
        </div>
      )}

      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
          {isEdit ? "Stop Name & Map Pin" : "Stop Name / Place"}
        </label>
        <PlaceAutocompleteInput
          required
          placeholder={isEdit ? undefined : "e.g. Ajmer, Chittorgarh, Pushkar..."}
          value={name}
          lat={coords.lat}
          lng={coords.lng}
          onChangeText={(text) => {
            setName(text);
            if (!isEdit || text.trim() !== editingStop?.name.trim()) {
              setCoords({ lat: null, lng: null });
            }
          }}
          onSelectPlace={(p) => {
            setName(p.shortName);
            setCoords({ lat: p.lat, lng: p.lng });
          }}
          onPickCoords={(c) => setCoords(c)}
        />
      </div>

      {!isEdit && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Mode to {name || "New Stop"}
            </label>
            <Select
              value={incomingMode}
              onChange={(e) => setIncomingMode(e.target.value as TravelMode)}
            >
              {TRAVEL_MODES.map((m) => (
                <option key={m} value={m}>
                  {TRAVEL_MODE_META[m].label}
                </option>
              ))}
            </Select>
          </div>
          {insertIsBetween && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Outgoing Mode from {name || "New Stop"}
              </label>
              <Select
                value={outgoingMode}
                onChange={(e) => setOutgoingMode(e.target.value as TravelMode)}
              >
                {TRAVEL_MODES.map((m) => (
                  <option key={m} value={m}>
                    {TRAVEL_MODE_META[m].label}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            {isEdit ? `Arrival (${trip.timezone})` : `Planned Arrival (${trip.timezone})`}
          </label>
          <Input
            type="datetime-local"
            value={arrival}
            onChange={(e) => setArrival(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            {isEdit
              ? `Departure (${trip.timezone})`
              : `Planned Departure (${trip.timezone})`}
          </label>
          <Input
            type="datetime-local"
            value={departure}
            onChange={(e) => setDeparture(e.target.value)}
          />
        </div>
      </div>

      <div className={isEdit ? "space-y-4" : "grid gap-3 sm:grid-cols-2"}>
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Duration of Stay (minutes)
          </label>
          <Input
            type="number"
            min="0"
            placeholder={isEdit ? undefined : "e.g. 240"}
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            {isEdit ? "Notes" : "Notes (optional)"}
          </label>
          <Input
            placeholder={isEdit ? undefined : "e.g. Lunch & Ana Sagar Lake"}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving..." : isEdit ? "Update Stop" : "Save Stop"}
        </Button>
      </div>
    </form>
  );
}

export function StopFormModal({
  state,
  onClose,
}: {
  state: StopModalState;
  onClose: () => void;
}) {
  const { workspace } = useTripWorkspace();
  const afterStopObj =
    state.kind === "add" && state.insertAfterStopId
      ? workspace.stops.find((s) => s.id === state.insertAfterStopId)
      : null;

  const title =
    state.kind === "edit"
      ? `Edit ${state.stop.name}`
      : afterStopObj
        ? `Insert Stop After ${afterStopObj.name}`
        : "Add New Stop to Route";

  const subtitle =
    state.kind === "add"
      ? "Type a city/place for autocomplete suggestions or pin it directly on the map."
      : undefined;

  const formKey =
    state.kind === "edit"
      ? `edit-${state.stop.id}-${state.stop.version}`
      : state.kind === "add"
        ? `add-${state.insertAfterStopId ?? "end"}-${state.phase}`
        : "closed";

  return (
    <Modal
      open={state.kind !== "closed"}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
    >
      {state.kind !== "closed" && (
        <StopFormBody key={formKey} state={state} onClose={onClose} />
      )}
    </Modal>
  );
}
