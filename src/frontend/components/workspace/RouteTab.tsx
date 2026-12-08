"use client";

import { useState } from "react";
import type {
  LegPhase,
  RouteLegDTO,
  RouteLegVariantDTO,
  RouteStopDTO,
  StopGuideDTO,
  TravelMode,
} from "@/contracts/types";
import {
  buildGoogleMapsRouteUrls,
  canDeleteStopFromRoute,
  canMoveStopInDirection,
  computeCurrentTripStage,
} from "@/domain/route";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { TRAVEL_MODE_META } from "../TravelModeBadge";
import { DeleteStopModal } from "./route/DeleteStopModal";
import { LegVariantModal } from "./route/LegVariantModal";
import { MirrorConfirmModal } from "./route/MirrorConfirmModal";
import { RouteHeaderActions } from "./route/RouteHeaderActions";
import { RouteLegConnector } from "./route/RouteLegConnector";
import { RouteMapPanel } from "./route/RouteMapPanel";
import { RouteStopCard } from "./route/RouteStopCard";
import { StopFormModal, type StopModalState } from "./route/StopFormModal";
import { StopGuideModal } from "./route/StopGuideModal";
import { TripStageBanner } from "./route/TripStageBanner";

export function RouteTab() {
  const { workspace, permissions, notify } = useTripWorkspace();
  const { busyKey, runMutation } = useTripMutation();
  const { trip, stops, legs, members } = workspace;

  const stageBanner = computeCurrentTripStage({ trip, stops, legs });
  const memberNameById = new Map(members.map((m) => [m.id, m.displayName]));
  const legMap = new Map(legs.map((l) => [`${l.fromStopId}->${l.toStopId}`, l]));

  const [showMap, setShowMap] = useState(true);
  const [mapPhaseFilter, setMapPhaseFilter] = useState<"ALL" | LegPhase>("ALL");
  const [movingInfo, setMovingInfo] = useState<{
    stopId: string;
    dir: -1 | 1;
  } | null>(null);

  const [stopModal, setStopModal] = useState<StopModalState>({ kind: "closed" });
  const [deletingStop, setDeletingStop] = useState<RouteStopDTO | null>(null);
  const [confirmMirrorOpen, setConfirmMirrorOpen] = useState(false);
  const [variantTarget, setVariantTarget] = useState<{
    leg: RouteLegDTO;
    variant?: RouteLegVariantDTO;
  } | null>(null);

  const [guideLoadingId, setGuideLoadingId] = useState<string | null>(null);
  const [activeGuide, setActiveGuide] = useState<StopGuideDTO | null>(null);

  const unmappedStopCount = stops.filter(
    (s) => s.lat == null || s.lng == null,
  ).length;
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

  async function handleConfirmDeleteStop(
    stop: RouteStopDTO,
    bridgedTravelMode: TravelMode,
  ) {
    await runMutation({
      key: "delete-stop",
      action: () =>
        apiClient.deleteStop(trip.id, stop.id, {
          expectedRouteVersion: trip.routeVersion,
          bridgedTravelMode,
        }),
      successMessage: `Removed stop "${stop.name}"`,
      errorFallback: "Failed to remove stop",
      refreshOnConflict: true,
      onSuccess: () => setDeletingStop(null),
    });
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
      await runMutation({
        key: "reorder-route",
        action: () =>
          apiClient.reorderRoute(trip.id, {
            expectedRouteVersion: trip.routeVersion,
            orderedStopIds: reordered.map((s) => s.id),
          }),
        successMessage: "Route order updated for everyone",
        errorFallback: "Failed to reorder route",
        refreshOnConflict: true,
      });
    } finally {
      setMovingInfo(null);
    }
  }

  async function handleLegModeChange(leg: RouteLegDTO, travelMode: TravelMode) {
    await runMutation({
      key: `leg-mode-${leg.id}`,
      action: () =>
        apiClient.updateLeg(trip.id, leg.id, {
          expectedRouteVersion: trip.routeVersion,
          travelMode,
        }),
      successMessage: `Travel mode set to ${TRAVEL_MODE_META[travelMode].label}`,
      errorFallback: "Failed to update travel mode",
      refreshOnConflict: true,
    });
  }

  async function handleTripTypeAction(
    action: "ENABLE_ROUND_TRIP" | "MIRROR_OUTBOUND" | "CONVERT_TO_ONE_WAY",
  ) {
    const messages = {
      ENABLE_ROUND_TRIP: "Return trip enabled!",
      MIRROR_OUTBOUND: "Outbound stops mirrored into return trip!",
      CONVERT_TO_ONE_WAY: "Converted trip back to One-Way",
    };
    await runMutation({
      key: "trip-type",
      action: () =>
        apiClient.convertTripType(trip.id, {
          expectedRouteVersion: trip.routeVersion,
          action,
          returnTravelMode: "TRAIN",
        }),
      successMessage: messages[action],
      errorFallback: "Could not update trip route type",
      refreshOnConflict: true,
      onSuccess: () => setConfirmMirrorOpen(false),
    });
  }

  async function handleDeleteVariant(legId: string, variantId: string) {
    await runMutation({
      key: `delete-variant-${variantId}`,
      action: () =>
        apiClient.deleteLegVariant(trip.id, legId, variantId, trip.routeVersion),
      successMessage: "Removed parallel travel option",
      errorFallback: "Could not remove parallel mode",
      refreshOnConflict: true,
    });
  }

  async function handleFetchGuide(stop: RouteStopDTO) {
    setGuideLoadingId(stop.id);
    try {
      const guide = await apiClient.fetchStopGuide(trip.id, stop.id);
      setActiveGuide(guide);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not load stop guide",
        "error",
      );
    } finally {
      setGuideLoadingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <TripStageBanner
        stageBanner={stageBanner}
        isReordering={Boolean(movingInfo)}
      />

      <RouteHeaderActions
        tripType={trip.tripType}
        stopCount={stops.length}
        canAddEditRoute={permissions.canAddEditRoute}
        canDeleteStop={permissions.canDeleteStop}
        showMap={showMap}
        tripTypeBusy={busyKey === "trip-type"}
        outboundIntermediateCount={outboundIntermediateCount}
        returnIntermediateCount={returnIntermediateCount}
        googleMapsRouteLinks={googleMapsRouteLinks}
        onToggleMap={() => setShowMap((v) => !v)}
        onEnableRoundTrip={() => handleTripTypeAction("ENABLE_ROUND_TRIP")}
        onMirrorOutbound={() => handleTripTypeAction("MIRROR_OUTBOUND")}
        onConfirmMirror={() => setConfirmMirrorOpen(true)}
        onConvertToOneWay={() => handleTripTypeAction("CONVERT_TO_ONE_WAY")}
        onAddStop={() => setStopModal({ kind: "add", phase: "OUTBOUND" })}
      />

      {showMap && (
        <RouteMapPanel
          tripType={trip.tripType}
          stops={stops}
          legs={legs}
          baseCurrency={trip.baseCurrency}
          phaseFilter={mapPhaseFilter}
          unmappedStopCount={unmappedStopCount}
          onChangePhaseFilter={setMapPhaseFilter}
        />
      )}

      <div className="space-y-2">
        {stops.map((stop, idx) => {
          const nextStop = idx < stops.length - 1 ? stops[idx + 1] : null;
          const leg = nextStop
            ? legMap.get(`${stop.id}->${nextStop.id}`)
            : undefined;
          const movingDir =
            movingInfo?.stopId === stop.id ? movingInfo.dir : null;

          return (
            <div key={stop.id} className="space-y-2">
              {idx === 0 && trip.tripType === "ROUND_TRIP" && (
                <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 px-1">
                  Outbound Journey
                </div>
              )}

              <RouteStopCard
                stop={stop}
                index={idx}
                timezone={trip.timezone}
                baseCurrency={trip.baseCurrency}
                canReorderRoute={permissions.canReorderRoute}
                canAddEditRoute={permissions.canAddEditRoute}
                canDeletePermission={permissions.canDeleteStop}
                canMoveUp={canMoveStopInDirection({
                  stops,
                  index: idx,
                  delta: -1,
                  tripType: trip.tripType,
                })}
                canMoveDown={canMoveStopInDirection({
                  stops,
                  index: idx,
                  delta: 1,
                  tripType: trip.tripType,
                })}
                canDeleteThisStop={
                  permissions.canDeleteStop &&
                  canDeleteStopFromRoute({
                    totalStops: stops.length,
                    stopRole: stop.stopRole,
                    tripType: trip.tripType,
                  })
                }
                isReordering={Boolean(movingInfo)}
                movingDir={movingDir}
                loadingGuide={guideLoadingId === stop.id}
                onFetchGuide={handleFetchGuide}
                onMove={handleMoveStop}
                onEdit={(s) => setStopModal({ kind: "edit", stop: s })}
                onDelete={(s) => setDeletingStop(s)}
              />

              {trip.tripType === "ROUND_TRIP" &&
                stop.stopRole === "DESTINATION" && (
                  <div className="pt-2 text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400 px-1">
                    Return Journey (Custom or Mirrored)
                  </div>
                )}

              {nextStop && leg && (
                <RouteLegConnector
                  fromStop={stop}
                  toStop={nextStop}
                  leg={leg}
                  canAddEditRoute={permissions.canAddEditRoute}
                  busy={busyKey !== null}
                  memberNameById={memberNameById}
                  onChangeMode={handleLegModeChange}
                  onOpenVariantModal={(targetLeg, variant) =>
                    setVariantTarget({ leg: targetLeg, variant })
                  }
                  onDeleteVariant={handleDeleteVariant}
                  onOpenInsertModal={(afterStopId, phase) =>
                    setStopModal({ kind: "add", insertAfterStopId: afterStopId, phase })
                  }
                />
              )}
            </div>
          );
        })}
      </div>

      <StopFormModal
        state={stopModal}
        onClose={() => setStopModal({ kind: "closed" })}
      />

      <DeleteStopModal
        stop={deletingStop}
        busy={busyKey === "delete-stop"}
        onClose={() => setDeletingStop(null)}
        onConfirm={handleConfirmDeleteStop}
      />

      <MirrorConfirmModal
        open={confirmMirrorOpen}
        returnIntermediateCount={returnIntermediateCount}
        busy={busyKey === "trip-type"}
        onClose={() => setConfirmMirrorOpen(false)}
        onConfirm={() => handleTripTypeAction("MIRROR_OUTBOUND")}
      />

      <LegVariantModal
        target={variantTarget}
        onClose={() => setVariantTarget(null)}
      />

      <StopGuideModal guide={activeGuide} onClose={() => setActiveGuide(null)} />
    </div>
  );
}
