"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Edit3,
  ExternalLink,
  Loader2,
  Map as MapIcon,
  MapPin,
  Navigation,
  Plus,
  Repeat,
  Split,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import {
  TRAVEL_MODES,
  type LegPhase,
  type RouteLegDTO,
  type RouteLegVariantDTO,
  type RouteStopDTO,
  type StopGuideDTO,
  type TravelMode,
  type TripWorkspaceDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import {
  formatDateTimeInputInZone,
  zonedDateTimeInputToUtcIso,
} from "@/domain/eligibility";
import { evaluateTripPermissions } from "@/domain/permissions";
import {
  buildGoogleMapsLegUrl,
  buildGoogleMapsRouteUrls,
  computeCurrentTripStage,
} from "@/domain/route";
import {
  apiClient,
  ApiClientError,
  broadcastTripUpdate,
} from "@/frontend/lib/api-client";
import { PlaceAutocompleteInput } from "../places/PlaceAutocompleteInput";
import { TRAVEL_MODE_META, TravelModeIcon } from "../TravelModeBadge";
import { Badge, Button, Card, Input, Modal, Select } from "../ui/Primitives";

const RouteMap = dynamic(() => import("./RouteMap"), {
  ssr: false,
  loading: () => (
    <div className="h-64 sm:h-80 w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] animate-pulse flex items-center justify-center text-xs text-[var(--text-muted)]">
      Loading interactive route map...
    </div>
  ),
});

function formatDuration(mins: number | null): string | null {
  if (!mins || mins <= 0) return null;
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const rem = mins % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (rem > 0 && days === 0) parts.push(`${rem}m`);
  return parts.join(" ") || "0m";
}

export function RouteTab({
  workspace,
  onWorkspaceUpdated,
  onRefreshLatest,
  onNotify,
}: {
  workspace: TripWorkspaceDTO;
  onWorkspaceUpdated: (next: TripWorkspaceDTO) => void;
  onRefreshLatest: () => Promise<void>;
  onNotify: (msg: string, tone?: "info" | "error") => void;
}) {
  const { trip, stops, legs, members, currentMember } = workspace;

  const perms = evaluateTripPermissions({
    tripStatus: trip.status,
    preset: trip.permissionPreset,
    policy: trip.permissionsPolicy,
    member: currentMember,
  });

  const stageBanner = computeCurrentTripStage({ trip, stops, legs });
  const memberNameById = new Map(members.map((m) => [m.id, m.displayName]));

  const [showMap, setShowMap] = useState(true);
  const [mapPhaseFilter, setMapPhaseFilter] = useState<"ALL" | LegPhase>("ALL");

  // Reorder loading state
  const [movingInfo, setMovingInfo] = useState<{
    stopId: string;
    dir: -1 | 1;
  } | null>(null);

  // Add / Insert Stop modal state
  const [addOpen, setAddOpen] = useState(false);
  const [insertAfterStopId, setInsertAfterStopId] = useState<string | undefined>(
    undefined,
  );
  const [insertPhase, setInsertPhase] = useState<LegPhase>("OUTBOUND");
  const [newStopName, setNewStopName] = useState("");
  const [newCoords, setNewCoords] = useState<{
    lat: number | null;
    lng: number | null;
  }>({ lat: null, lng: null });
  const [incomingMode, setIncomingMode] = useState<TravelMode>("CAR");
  const [outgoingMode, setOutgoingMode] = useState<TravelMode>("CAR");
  const [newArrival, setNewArrival] = useState("");
  const [newDeparture, setNewDeparture] = useState("");
  const [newDuration, setNewDuration] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [savingStop, setSavingStop] = useState(false);

  // Edit Stop modal state
  const [editingStop, setEditingStop] = useState<RouteStopDTO | null>(null);
  const [editName, setEditName] = useState("");
  const [editCoords, setEditCoords] = useState<{
    lat: number | null;
    lng: number | null;
  }>({ lat: null, lng: null });
  const [editArrival, setEditArrival] = useState("");
  const [editDeparture, setEditDeparture] = useState("");
  const [editDuration, setEditDuration] = useState("");
  const [editNotes, setEditNotes] = useState("");

  // Delete Stop modal state
  const [deletingStop, setDeletingStop] = useState<RouteStopDTO | null>(null);
  const [bridgedMode, setBridgedMode] = useState<TravelMode>("CAR");

  // Round-trip / Mirror confirmation state
  const [confirmMirrorOpen, setConfirmMirrorOpen] = useState(false);
  const [tripTypeBusy, setTripTypeBusy] = useState(false);

  // Leg Parallel Variant modal state
  const [variantLeg, setVariantLeg] = useState<RouteLegDTO | null>(null);
  const [editingVariantId, setEditingVariantId] = useState<string | undefined>(
    undefined,
  );
  const [variantLabel, setVariantLabel] = useState("");
  const [variantMode, setVariantMode] = useState<TravelMode>("FLIGHT");
  const [variantMembers, setVariantMembers] = useState<Record<string, boolean>>({});
  const [savingVariant, setSavingVariant] = useState(false);

  // AI Stop Guide modal state
  const [guideLoadingId, setGuideLoadingId] = useState<string | null>(null);
  const [activeGuide, setActiveGuide] = useState<StopGuideDTO | null>(null);

  const legMap = new Map<string, RouteLegDTO>();
  for (const l of legs) {
    legMap.set(`${l.fromStopId}->${l.toStopId}`, l);
  }

  async function handleConflictOrError(err: unknown, fallback: string) {
    if (err instanceof ApiClientError && err.status === 409) {
      await onRefreshLatest();
      onNotify(err.message, "info");
      return;
    }
    onNotify(err instanceof Error ? err.message : fallback, "error");
  }

  function openInsertModal(afterStopId?: string, legPhase: LegPhase = "OUTBOUND") {
    setInsertAfterStopId(afterStopId);
    setInsertPhase(legPhase);
    setNewStopName("");
    setNewCoords({ lat: null, lng: null });
    setIncomingMode("CAR");
    setOutgoingMode("CAR");
    setNewArrival("");
    setNewDeparture("");
    setNewDuration("");
    setNewNotes("");
    setAddOpen(true);
  }

  async function handleCreateStop(e: React.FormEvent) {
    e.preventDefault();
    setSavingStop(true);
    try {
      const next = await apiClient.addStop(trip.id, {
        name: newStopName,
        insertAfterStopId,
        legPhase: insertPhase,
        expectedRouteVersion: trip.routeVersion,
        incomingTravelMode: incomingMode,
        outgoingTravelMode: outgoingMode,
        arrivalAt: newArrival
          ? zonedDateTimeInputToUtcIso(newArrival, trip.timezone)
          : null,
        departureAt: newDeparture
          ? zonedDateTimeInputToUtcIso(newDeparture, trip.timezone)
          : null,
        durationMinutes: newDuration.trim() ? Number(newDuration) : null,
        notes: newNotes.trim() || null,
        lat: newCoords.lat,
        lng: newCoords.lng,
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      setAddOpen(false);
      onNotify(`Added stop "${newStopName}"`);
    } catch (err) {
      await handleConflictOrError(err, "Failed to add stop");
    } finally {
      setSavingStop(false);
    }
  }

  function openEditModal(stop: RouteStopDTO) {
    setEditingStop(stop);
    setEditName(stop.name);
    setEditCoords({ lat: stop.lat, lng: stop.lng });
    setEditArrival(formatDateTimeInputInZone(stop.arrivalAt, trip.timezone));
    setEditDeparture(formatDateTimeInputInZone(stop.departureAt, trip.timezone));
    setEditDuration(
      stop.durationMinutes != null ? String(stop.durationMinutes) : "",
    );
    setEditNotes(stop.notes ?? "");
  }

  async function handleSaveEditStop(e: React.FormEvent) {
    e.preventDefault();
    if (!editingStop) return;
    setSavingStop(true);
    try {
      const next = await apiClient.updateStop(trip.id, editingStop.id, {
        expectedVersion: editingStop.version,
        name: editName,
        arrivalAt: editArrival
          ? zonedDateTimeInputToUtcIso(editArrival, trip.timezone)
          : null,
        departureAt: editDeparture
          ? zonedDateTimeInputToUtcIso(editDeparture, trip.timezone)
          : null,
        durationMinutes: editDuration.trim() ? Number(editDuration) : null,
        notes: editNotes.trim() || null,
        lat: editCoords.lat,
        lng: editCoords.lng,
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      setEditingStop(null);
      onNotify(`Updated "${editName}"`);
    } catch (err) {
      await handleConflictOrError(err, "Failed to update stop");
    } finally {
      setSavingStop(false);
    }
  }

  async function handleConfirmDeleteStop() {
    if (!deletingStop) return;
    setSavingStop(true);
    try {
      const next = await apiClient.deleteStop(trip.id, deletingStop.id, {
        expectedRouteVersion: trip.routeVersion,
        bridgedTravelMode: bridgedMode,
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      setDeletingStop(null);
      onNotify(`Removed stop "${deletingStop.name}"`);
    } catch (err) {
      await handleConflictOrError(err, "Failed to remove stop");
    } finally {
      setSavingStop(false);
    }
  }

  async function handleMoveStop(index: number, delta: -1 | 1) {
    if (movingInfo) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= stops.length) return;
    const reordered = [...stops];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);

    setMovingInfo({ stopId: moved.id, dir: delta });
    try {
      const next = await apiClient.reorderRoute(trip.id, {
        expectedRouteVersion: trip.routeVersion,
        orderedStopIds: reordered.map((s) => s.id),
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify("Route order updated for everyone");
    } catch (err) {
      await handleConflictOrError(err, "Failed to reorder route");
    } finally {
      setMovingInfo(null);
    }
  }

  async function handleLegModeChange(leg: RouteLegDTO, travelMode: TravelMode) {
    try {
      const next = await apiClient.updateLeg(trip.id, leg.id, {
        expectedRouteVersion: trip.routeVersion,
        travelMode,
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify(`Travel mode set to ${TRAVEL_MODE_META[travelMode].label}`);
    } catch (err) {
      await handleConflictOrError(err, "Failed to update travel mode");
    }
  }

  async function handleTripTypeAction(
    action: "ENABLE_ROUND_TRIP" | "MIRROR_OUTBOUND" | "CONVERT_TO_ONE_WAY",
  ) {
    setTripTypeBusy(true);
    try {
      const next = await apiClient.convertTripType(trip.id, {
        expectedRouteVersion: trip.routeVersion,
        action,
        returnTravelMode: "TRAIN",
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      setConfirmMirrorOpen(false);
      onNotify(
        action === "ENABLE_ROUND_TRIP"
          ? "Return trip enabled!"
          : action === "MIRROR_OUTBOUND"
            ? "Outbound stops mirrored into return trip!"
            : "Converted trip back to One-Way",
      );
    } catch (err) {
      await handleConflictOrError(err, "Could not update trip route type");
    } finally {
      setTripTypeBusy(false);
    }
  }

  function openVariantModal(leg: RouteLegDTO, variant?: RouteLegVariantDTO) {
    setVariantLeg(leg);
    setEditingVariantId(variant?.id);
    setVariantLabel(variant?.label ?? "");
    setVariantMode(variant?.travelMode ?? "FLIGHT");
    const sel: Record<string, boolean> = {};
    for (const m of members) {
      sel[m.id] = variant ? variant.memberIds.includes(m.id) : false;
    }
    setVariantMembers(sel);
  }

  async function handleSaveVariant(e: React.FormEvent) {
    e.preventDefault();
    if (!variantLeg) return;
    const memberIds = Object.entries(variantMembers)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    if (memberIds.length === 0) {
      onNotify("Select at least one traveller for this parallel mode", "error");
      return;
    }

    setSavingVariant(true);
    try {
      const next = await apiClient.upsertLegVariant(trip.id, variantLeg.id, {
        expectedRouteVersion: trip.routeVersion,
        variantId: editingVariantId,
        label: variantLabel || TRAVEL_MODE_META[variantMode].label,
        travelMode: variantMode,
        memberIds,
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      setVariantLeg(null);
      onNotify("Parallel travel mode saved");
    } catch (err) {
      await handleConflictOrError(err, "Could not save parallel mode");
    } finally {
      setSavingVariant(false);
    }
  }

  async function handleDeleteVariant(legId: string, variantId: string) {
    try {
      const next = await apiClient.deleteLegVariant(
        trip.id,
        legId,
        variantId,
        trip.routeVersion,
      );
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify("Removed parallel travel option");
    } catch (err) {
      await handleConflictOrError(err, "Could not remove parallel mode");
    }
  }

  async function handleFetchGuide(stop: RouteStopDTO) {
    setGuideLoadingId(stop.id);
    try {
      const guide = await apiClient.fetchStopGuide(trip.id, stop.id);
      setActiveGuide(guide);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Could not load stop guide",
        "error",
      );
    } finally {
      setGuideLoadingId(null);
    }
  }

  const unmappedStops = stops.filter((s) => s.lat == null || s.lng == null);
  const afterStopObj = insertAfterStopId
    ? stops.find((s) => s.id === insertAfterStopId)
    : null;
  const insertIsBetween = Boolean(afterStopObj) || trip.tripType === "ROUND_TRIP";

  const destIdx = stops.findIndex((s) => s.stopRole === "DESTINATION");
  const returnIntermediateCount = stops.filter(
    (s) => s.stopRole === "RETURN_STOP",
  ).length;
  const outboundIntermediateCount = stops.filter(
    (s) => s.stopRole === "INTERMEDIATE",
  ).length;
  const googleMapsRouteLinks = buildGoogleMapsRouteUrls({
    stops,
    legs,
    phaseFilter: trip.tripType === "ROUND_TRIP" ? mapPhaseFilter : "ALL",
  });

  function canMoveStopUp(stop: RouteStopDTO, idx: number): boolean {
    if (trip.tripType === "ONE_WAY") return idx > 0;
    if (
      stop.stopRole === "ORIGIN" ||
      stop.stopRole === "DESTINATION" ||
      stop.stopRole === "RETURN_HOME"
    ) {
      return false;
    }
    if (stop.legPhase === "OUTBOUND") return idx > 1;
    return idx > destIdx + 1;
  }

  function canMoveStopDown(stop: RouteStopDTO, idx: number): boolean {
    if (trip.tripType === "ONE_WAY") return idx < stops.length - 1;
    if (
      stop.stopRole === "ORIGIN" ||
      stop.stopRole === "DESTINATION" ||
      stop.stopRole === "RETURN_HOME"
    ) {
      return false;
    }
    if (stop.legPhase === "OUTBOUND") return idx < destIdx - 1;
    return idx < stops.length - 2;
  }

  function canDeleteThisStop(stop: RouteStopDTO): boolean {
    if (!perms.canDeleteStop) return false;
    if (stops.length <= 2) return false;
    if (
      trip.tripType === "ROUND_TRIP" &&
      (stop.stopRole === "ORIGIN" ||
        stop.stopRole === "DESTINATION" ||
        stop.stopRole === "RETURN_HOME")
    ) {
      return false;
    }
    return true;
  }

  return (
    <div className="space-y-5">
      {/* Schedule-Inferred Current Stage Banner (Zero Manual Check-ins) */}
      <Card className="p-3.5 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-[var(--bg-surface)] to-[var(--bg-elevated)]">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <Navigation className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <Badge tone={stageBanner.tone}>{stageBanner.statusLabel}</Badge>
              <span className="text-xs sm:text-sm font-semibold">
                {stageBanner.headline}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              {stageBanner.subline}
            </p>
          </div>
        </div>
        {movingInfo && (
          <Badge tone="cyan">
            <Loader2 className="h-3 w-3 animate-spin" />
            Reordering route...
          </Badge>
        )}
      </Card>

      {/* Route Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            {trip.tripType === "ROUND_TRIP"
              ? "Round-Trip Route & Travel Modes"
              : "Multi-Stop Route & Travel Modes"}
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            {stops.length} stops ·{" "}
            {perms.canAddEditRoute
              ? "Insert stops, set parallel leg modes, or adjust schedule."
              : "View shared route & AI stop companion."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {googleMapsRouteLinks.map((gLink) => (
            <a
              key={gLink.label}
              href={gLink.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-primary)] hover:opacity-90"
            >
              <ExternalLink className="h-3.5 w-3.5 text-emerald-400" />
              {gLink.label}
            </a>
          ))}

          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShowMap((v) => !v)}
          >
            <MapIcon className="h-3.5 w-3.5 text-cyan-400" />
            {showMap ? "Hide Map" : "Show Map"}
          </Button>

          {perms.canAddEditRoute && trip.tripType === "ONE_WAY" && (
            <Button
              size="sm"
              variant="secondary"
              disabled={tripTypeBusy}
              onClick={() => handleTripTypeAction("ENABLE_ROUND_TRIP")}
            >
              <Repeat className="h-3.5 w-3.5 text-indigo-400" />
              Add Return Trip
            </Button>
          )}

          {perms.canAddEditRoute && trip.tripType === "ROUND_TRIP" && (
            <>
              {outboundIntermediateCount > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={tripTypeBusy}
                  onClick={() => {
                    if (returnIntermediateCount > 0) {
                      setConfirmMirrorOpen(true);
                    } else {
                      handleTripTypeAction("MIRROR_OUTBOUND");
                    }
                  }}
                >
                  <Repeat className="h-3.5 w-3.5 text-amber-400" />
                  Mirror Outbound
                </Button>
              )}
              {perms.canDeleteStop && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={tripTypeBusy}
                  onClick={() => handleTripTypeAction("CONVERT_TO_ONE_WAY")}
                >
                  Switch to One-Way
                </Button>
              )}
            </>
          )}

          {perms.canAddEditRoute && (
            <Button size="sm" onClick={() => openInsertModal(undefined, "OUTBOUND")}>
              <Plus className="h-3.5 w-3.5" />
              Add Stop
            </Button>
          )}
        </div>
      </div>

      {/* Interactive Map */}
      {showMap && (
        <Card className="p-3">
          {trip.tripType === "ROUND_TRIP" && (
            <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
              <div className="flex gap-1.5">
                {(["ALL", "OUTBOUND", "RETURN"] as const).map((phase) => (
                  <button
                    key={phase}
                    type="button"
                    onClick={() => setMapPhaseFilter(phase)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                      mapPhaseFilter === phase
                        ? "bg-cyan-500 text-slate-950 font-semibold"
                        : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                    }`}
                  >
                    {phase === "ALL"
                      ? "All Legs"
                      : phase === "OUTBOUND"
                        ? "Outbound"
                        : "Return"}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-[var(--text-muted)]">
                Dashed segments indicate return or flight/walk legs
              </span>
            </div>
          )}

          <RouteMap
            stops={stops}
            legs={legs}
            baseCurrency={trip.baseCurrency}
            phaseFilter={mapPhaseFilter}
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
            <div className="flex flex-wrap items-center gap-3">
              {TRAVEL_MODES.map((m) => (
                <span key={m} className="inline-flex items-center gap-1">
                  <span
                    className="inline-block h-2 w-4 rounded-full"
                    style={{ backgroundColor: TRAVEL_MODE_META[m].color }}
                  />
                  {TRAVEL_MODE_META[m].label}
                </span>
              ))}
            </div>
            {unmappedStops.length > 0 && (
              <span className="text-amber-400">
                {unmappedStops.length} stop(s) pending coordinates (edit stop to pick pin)
              </span>
            )}
          </div>
        </Card>
      )}

      {/* Timeline */}
      <div className="space-y-2">
        {stops.map((stop, idx) => {
          const nextStop = idx < stops.length - 1 ? stops[idx + 1] : null;
          const leg = nextStop
            ? legMap.get(`${stop.id}->${nextStop.id}`)
            : undefined;
          const durationText = formatDuration(stop.durationMinutes);
          const isMovingUp =
            movingInfo?.stopId === stop.id && movingInfo.dir === -1;
          const isMovingDown =
            movingInfo?.stopId === stop.id && movingInfo.dir === 1;

          const showPhaseDivider =
            trip.tripType === "ROUND_TRIP" && stop.stopRole === "DESTINATION";

          return (
            <div key={stop.id} className="space-y-2">
              {idx === 0 && trip.tripType === "ROUND_TRIP" && (
                <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400 px-1">
                  Outbound Journey
                </div>
              )}

              <Card className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-slate-950 ${
                        stop.stopRole === "ORIGIN"
                          ? "bg-emerald-400"
                          : stop.stopRole === "DESTINATION"
                            ? "bg-rose-400"
                            : stop.stopRole === "RETURN_HOME"
                              ? "bg-purple-400"
                              : stop.legPhase === "RETURN"
                                ? "bg-amber-400"
                                : "bg-cyan-400"
                      }`}
                    >
                      {idx + 1}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold">{stop.name}</h3>
                        <Badge
                          tone={
                            stop.stopRole === "ORIGIN"
                              ? "emerald"
                              : stop.stopRole === "DESTINATION"
                                ? "rose"
                                : stop.legPhase === "RETURN"
                                  ? "amber"
                                  : "cyan"
                          }
                        >
                          {stop.stopRole.replace("_", " ")}
                        </Badge>
                        {durationText && (
                          <Badge tone="indigo">
                            <Clock className="h-3 w-3" />
                            Stay {durationText}
                          </Badge>
                        )}
                        {stop.stopSpendMinor > 0 && (
                          <Badge tone="neutral" className="font-mono-num">
                            {formatCurrency(stop.stopSpendMinor, trip.baseCurrency)}
                          </Badge>
                        )}
                      </div>

                      {(stop.arrivalAt || stop.departureAt) && (
                        <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-[var(--text-muted)]">
                          {stop.arrivalAt && (
                            <span>
                              Arr:{" "}
                              {new Date(stop.arrivalAt).toLocaleString("en-IN", {
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                                timeZone: trip.timezone,
                              })}
                            </span>
                          )}
                          {stop.departureAt && (
                            <span>
                              Dep:{" "}
                              {new Date(stop.departureAt).toLocaleString("en-IN", {
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                                timeZone: trip.timezone,
                              })}
                            </span>
                          )}
                        </div>
                      )}

                      {stop.notes && (
                        <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                          {stop.notes}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Stop Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleFetchGuide(stop)}
                      disabled={guideLoadingId === stop.id}
                    >
                      <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                      {guideLoadingId === stop.id ? "Loading..." : "AI Guide"}
                    </Button>

                    {perms.canReorderRoute && (
                      <>
                        <button
                          type="button"
                          disabled={
                            Boolean(movingInfo) || !canMoveStopUp(stop, idx)
                          }
                          onClick={() => handleMoveStop(idx, -1)}
                          title="Move stop earlier"
                          className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] disabled:opacity-35 cursor-pointer"
                        >
                          {isMovingUp ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                          ) : (
                            <ArrowUp className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={
                            Boolean(movingInfo) || !canMoveStopDown(stop, idx)
                          }
                          onClick={() => handleMoveStop(idx, 1)}
                          title="Move stop later"
                          className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] disabled:opacity-35 cursor-pointer"
                        >
                          {isMovingDown ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </>
                    )}

                    {perms.canAddEditRoute && (
                      <button
                        type="button"
                        onClick={() => openEditModal(stop)}
                        title="Edit stop"
                        className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {perms.canDeleteStop && (
                      <button
                        type="button"
                        disabled={!canDeleteThisStop(stop)}
                        onClick={() => {
                          setBridgedMode("CAR");
                          setDeletingStop(stop);
                        }}
                        title={
                          canDeleteThisStop(stop)
                            ? "Remove stop"
                            : "Anchor stops cannot be removed"
                        }
                        className="rounded-lg border border-[var(--border-subtle)] p-2 text-rose-400 hover:bg-rose-500/10 disabled:opacity-35 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </Card>

              {showPhaseDivider && (
                <div className="pt-2 text-[11px] font-semibold uppercase tracking-wider text-amber-400 px-1">
                  Return Journey (Custom or Mirrored)
                </div>
              )}

              {/* Leg Connector + Parallel Travel Modes + Insert Between */}
              {nextStop && leg && (
                <div className="ml-4 sm:ml-6 space-y-2 border-l-2 border-dashed border-[var(--border-strong)] pl-4 py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium"
                        style={{ color: TRAVEL_MODE_META[leg.travelMode].color }}
                      >
                        <TravelModeIcon mode={leg.travelMode} className="h-3.5 w-3.5" />
                        {stop.name} → {nextStop.name}
                      </span>

                      {perms.canAddEditRoute ? (
                        <select
                          aria-label={`Travel mode from ${stop.name} to ${nextStop.name}`}
                          value={leg.travelMode}
                          onChange={(e) =>
                            handleLegModeChange(leg, e.target.value as TravelMode)
                          }
                          className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)] cursor-pointer"
                        >
                          {TRAVEL_MODES.map((m) => (
                            <option key={m} value={m}>
                              {TRAVEL_MODE_META[m].label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Badge tone="neutral">
                          {TRAVEL_MODE_META[leg.travelMode].label}
                        </Badge>
                      )}

                      {perms.canAddEditRoute && (
                        <button
                          type="button"
                          onClick={() => openVariantModal(leg)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Split className="h-3 w-3 text-indigo-400" />
                          + Parallel Mode
                        </button>
                      )}

                      {leg.estimatedMinutes && (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          ~{formatDuration(leg.estimatedMinutes)}
                        </span>
                      )}

                      <a
                        href={buildGoogleMapsLegUrl({
                          from: stop,
                          to: nextStop,
                          travelMode: leg.travelMode,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-emerald-400 hover:bg-emerald-500/10"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Open in Google Maps
                      </a>
                    </div>

                    {perms.canAddEditRoute && (
                      <button
                        type="button"
                        onClick={() => openInsertModal(stop.id, leg.legPhase)}
                        className="inline-flex items-center gap-1 rounded-lg border border-dashed border-cyan-500/40 bg-cyan-500/8 px-2.5 py-1 text-[11px] font-medium text-cyan-400 hover:bg-cyan-500/15 cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                        Insert stop between {stop.name} &amp; {nextStop.name}
                      </button>
                    )}
                  </div>

                  {/* Parallel Travel Variants Display */}
                  {leg.variants.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {leg.variants.map((v) => {
                        const who = v.memberIds
                          .map((id) => memberNameById.get(id) ?? "Member")
                          .join(", ");
                        return (
                          <div
                            key={v.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] text-indigo-200"
                          >
                            <TravelModeIcon
                              mode={v.travelMode}
                              className="h-3 w-3 text-indigo-300"
                            />
                            <span>
                              <strong>{v.label}:</strong> {who}
                            </span>
                            <a
                              href={buildGoogleMapsLegUrl({
                                from: stop,
                                to: nextStop,
                                travelMode: v.travelMode,
                              })}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Open ${v.label} route in Google Maps`}
                              className="ml-0.5 text-emerald-400 hover:text-emerald-300"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            {perms.canAddEditRoute && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openVariantModal(leg, v)}
                                  className="ml-1 text-indigo-300 hover:text-white cursor-pointer"
                                  title="Edit parallel travel option"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteVariant(leg.id, v.id)}
                                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                                  title="Remove parallel travel option"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Add / Insert Stop Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={
          afterStopObj
            ? `Insert Stop After ${afterStopObj.name}`
            : "Add New Stop to Route"
        }
        subtitle="Type a city/place for autocomplete suggestions or pin it directly on the map."
      >
        <form onSubmit={handleCreateStop} className="space-y-4">
          {!afterStopObj && trip.tripType === "ROUND_TRIP" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Add to Which Journey Phase?
              </label>
              <Select
                value={insertPhase}
                onChange={(e) => setInsertPhase(e.target.value as LegPhase)}
              >
                <option value="OUTBOUND">Outbound (before Destination)</option>
                <option value="RETURN">Return (different return route stop)</option>
              </Select>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Stop Name / Place
            </label>
            <PlaceAutocompleteInput
              required
              placeholder="e.g. Ajmer, Chittorgarh, Pushkar..."
              value={newStopName}
              lat={newCoords.lat}
              lng={newCoords.lng}
              onChangeText={(text) => {
                setNewStopName(text);
                setNewCoords({ lat: null, lng: null });
              }}
              onSelectPlace={(p) => {
                setNewStopName(p.shortName);
                setNewCoords({ lat: p.lat, lng: p.lng });
              }}
              onPickCoords={(c) => setNewCoords(c)}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Mode to {newStopName || "New Stop"}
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
                  Outgoing Mode from {newStopName || "New Stop"}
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

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Planned Arrival ({trip.timezone})
              </label>
              <Input
                type="datetime-local"
                value={newArrival}
                onChange={(e) => setNewArrival(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Planned Departure ({trip.timezone})
              </label>
              <Input
                type="datetime-local"
                value={newDeparture}
                onChange={(e) => setNewDeparture(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Duration of Stay (minutes)
              </label>
              <Input
                type="number"
                min="0"
                placeholder="e.g. 240"
                value={newDuration}
                onChange={(e) => setNewDuration(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Notes (optional)
              </label>
              <Input
                placeholder="e.g. Lunch & Ana Sagar Lake"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingStop}>
              {savingStop ? "Saving..." : "Save Stop"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Stop Modal */}
      <Modal
        open={Boolean(editingStop)}
        onClose={() => setEditingStop(null)}
        title={`Edit ${editingStop?.name ?? "Stop"}`}
      >
        <form onSubmit={handleSaveEditStop} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Stop Name &amp; Map Pin
            </label>
            <PlaceAutocompleteInput
              required
              value={editName}
              lat={editCoords.lat}
              lng={editCoords.lng}
              onChangeText={(text) => setEditName(text)}
              onSelectPlace={(p) => {
                setEditName(p.shortName);
                setEditCoords({ lat: p.lat, lng: p.lng });
              }}
              onPickCoords={(c) => setEditCoords(c)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Arrival ({trip.timezone})
              </label>
              <Input
                type="datetime-local"
                value={editArrival}
                onChange={(e) => setEditArrival(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Departure ({trip.timezone})
              </label>
              <Input
                type="datetime-local"
                value={editDeparture}
                onChange={(e) => setEditDeparture(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Duration of Stay (minutes)
            </label>
            <Input
              type="number"
              min="0"
              value={editDuration}
              onChange={(e) => setEditDuration(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Notes
            </label>
            <Input
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditingStop(null)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savingStop}>
              {savingStop ? "Saving..." : "Update Stop"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Stop Confirmation */}
      <Modal
        open={Boolean(deletingStop)}
        onClose={() => setDeletingStop(null)}
        title={`Remove "${deletingStop?.name}"?`}
        subtitle="Expenses tagged to this stop stay intact."
      >
        <div className="space-y-4">
          {(deletingStop?.stopRole === "INTERMEDIATE" ||
            deletingStop?.stopRole === "RETURN_STOP") && (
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
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDeletingStop(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={handleConfirmDeleteStop}
              disabled={savingStop}
            >
              {savingStop ? "Removing..." : "Remove Stop"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirm Replacing Existing Return Stops via Mirror */}
      <Modal
        open={confirmMirrorOpen}
        onClose={() => setConfirmMirrorOpen(false)}
        title="Replace Existing Return Stops?"
        subtitle="You already have custom return stops on this route."
      >
        <div className="space-y-4 text-xs text-[var(--text-muted)]">
          <p>
            Mirroring outbound stops will replace the {returnIntermediateCount}{" "}
            existing return stop(s) with reversed outbound stops. Any expenses
            logged at removed return stops will remain intact (untagged).
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmMirrorOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={tripTypeBusy}
              onClick={() => handleTripTypeAction("MIRROR_OUTBOUND")}
            >
              {tripTypeBusy ? "Mirroring..." : "Replace & Mirror"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Parallel Travel Mode Variant Modal */}
      <Modal
        open={Boolean(variantLeg)}
        onClose={() => setVariantLeg(null)}
        title="Parallel Travel Mode (Independent Travellers)"
        subtitle="Specify members travelling by a different mode on this leg."
      >
        <form onSubmit={handleSaveVariant} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Label
              </label>
              <Input
                required
                placeholder="e.g. Morning Flight, Solo Bike"
                value={variantLabel}
                onChange={(e) => setVariantLabel(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Travel Mode
              </label>
              <Select
                value={variantMode}
                onChange={(e) => setVariantMode(e.target.value as TravelMode)}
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
              <Users className="inline h-3.5 w-3.5 mr-1 text-cyan-400" />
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
                    checked={Boolean(variantMembers[m.id])}
                    onChange={(e) =>
                      setVariantMembers((prev) => ({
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
            <Button
              type="button"
              variant="ghost"
              onClick={() => setVariantLeg(null)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savingVariant}>
              {savingVariant ? "Saving..." : "Save Parallel Mode"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* AI Stop Companion Modal */}
      <Modal
        open={Boolean(activeGuide)}
        onClose={() => setActiveGuide(null)}
        title={`Stop Guide: ${activeGuide?.stopName ?? ""}`}
        subtitle={
          activeGuide?.source === "gemini"
            ? "Powered by Gemini AI (non-monetary travel highlights only)"
            : "Curated travel highlights (deterministic offline fallback)"
        }
      >
        {activeGuide && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 p-3 text-[var(--text-primary)]">
              <div className="font-semibold text-cyan-400 mb-1 flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5" />
                Arrival &amp; Transit Overview
              </div>
              <p>{activeGuide.travelSummary}</p>
            </div>

            <div>
              <h4 className="font-semibold mb-1.5">Top Places to Visit</h4>
              <ul className="space-y-1 text-[var(--text-muted)] list-disc pl-4">
                {activeGuide.placesToVisit.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>

            <div>
              <h4 className="font-semibold mb-1.5">Local Food &amp; Specialties</h4>
              <ul className="space-y-1 text-[var(--text-muted)] list-disc pl-4">
                {activeGuide.localFoods.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>

            <div>
              <h4 className="font-semibold mb-1.5">Practical Group Tips</h4>
              <ul className="space-y-1 text-[var(--text-muted)] list-disc pl-4">
                {activeGuide.practicalTips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
