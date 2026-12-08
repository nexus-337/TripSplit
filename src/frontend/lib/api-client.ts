"use client";

import type {
  ConvertTripTypeInput,
  CreateExpenseInput,
  CreateStopInput,
  CreateTripInput,
  DeleteStopInput,
  JoinTripInput,
  RecordSettlementInput,
  ReorderRouteInput,
  UpdateExpenseInput,
  UpdateLegInput,
  UpdateMemberInput,
  UpdateStopInput,
  UpdateTripInput,
  UpsertLegVariantInput,
} from "@/contracts/schemas";
import type {
  AnalyticsDTO,
  PlaceSuggestionDTO,
  RecoverSessionResponseDTO,
  SendMessageResponseDTO,
  SessionInfoDTO,
  StopGuideDTO,
  SyncStatusDTO,
  TripMemberDTO,
  TripWorkspaceDTO,
  UserTripListItemDTO,
} from "@/contracts/types";

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const DEMO_ACTOR_STORAGE_PREFIX = "tripsplit_demo_actor_";
const TRIPS_CACHE_STORAGE_KEY = "tripsplit_cached_trips_v1";

export function getCachedTrips(): UserTripListItemDTO[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(TRIPS_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UserTripListItemDTO[]) : [];
  } catch {
    return [];
  }
}

export function setCachedTrips(trips: UserTripListItemDTO[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TRIPS_CACHE_STORAGE_KEY, JSON.stringify(trips));
  } catch {
    // Ignore storage unavailability
  }
}

export function clearCachedTrips(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TRIPS_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

export function getStoredDemoActorId(tripId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(`${DEMO_ACTOR_STORAGE_PREFIX}${tripId}`);
  } catch {
    return null;
  }
}

export function setStoredDemoActorId(tripId: string, memberId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`${DEMO_ACTOR_STORAGE_PREFIX}${tripId}`, memberId);
  } catch {
    // Ignore storage unavailability
  }
}

export function broadcastTripUpdate(tripId: string, eventVersion: number): void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(`tripsplit:${tripId}`);
    channel.postMessage({ type: "TRIP_UPDATED", eventVersion });
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors
  }
}

async function requestJson<T>(
  url: string,
  options?: RequestInit & { tripIdForDemoHeader?: string },
): Promise<T> {
  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (options?.tripIdForDemoHeader) {
    const demoActorId = getStoredDemoActorId(options.tripIdForDemoHeader);
    if (demoActorId) {
      headers.set("X-Demo-Member-Id", demoActorId);
    }
  }

  const res = await fetch(url, {
    ...options,
    headers,
    cache: "no-store",
  });

  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      payload = await res.json();
    } catch {
      // ignore non-json
    }
    throw new ApiClientError(
      res.status,
      payload.error?.code ?? "REQUEST_FAILED",
      payload.error?.message ?? `Request failed (${res.status})`,
      payload.error?.details,
    );
  }

  return (await res.json()) as T;
}

export const apiClient = {
  async suggestPlaces(query: string, signal?: AbortSignal): Promise<PlaceSuggestionDTO[]> {
    const normalized = query.trim().toLowerCase();
    if (normalized.length < 2) return [];
    const res = await requestJson<{ suggestions: PlaceSuggestionDTO[] }>(
      `/api/places/suggest?q=${encodeURIComponent(normalized)}`,
      { signal },
    );
    return res.suggestions;
  },

  getSessionInfo(): Promise<SessionInfoDTO> {
    return requestJson("/api/auth/session");
  },

  ensureSession(): Promise<SessionInfoDTO> {
    return requestJson("/api/auth/session", { method: "POST" });
  },

  recoverBySecretCode(secretCode: string): Promise<RecoverSessionResponseDTO> {
    return requestJson("/api/auth/recover", {
      method: "POST",
      body: JSON.stringify({ secretCode }),
    });
  },

  logoutSession(): Promise<{ ok: boolean }> {
    return requestJson("/api/auth/logout", { method: "POST" });
  },

  listMyTrips(): Promise<{ trips: UserTripListItemDTO[] }> {
    return requestJson("/api/trips");
  },

  createTrip(input: CreateTripInput): Promise<{
    tripId: string;
    inviteCode: string;
    secretCode?: string;
  }> {
    return requestJson("/api/trips", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  launchDemoTrip(): Promise<{
    tripId: string;
    inviteCode: string;
    secretCode?: string;
  }> {
    return requestJson("/api/trips/demo", { method: "POST" });
  },

  getInvitePreview(code: string): Promise<{
    tripId: string;
    name: string;
    origin: string;
    destination: string;
    startDate: string;
    endDate: string;
    baseCurrency: string;
    status: string;
    isDemo: boolean;
    memberCount: number;
  }> {
    return requestJson(`/api/join?code=${encodeURIComponent(code)}`);
  },

  joinTrip(input: JoinTripInput): Promise<{
    tripId: string;
    member: TripMemberDTO;
    alreadyMember: boolean;
    secretCode?: string;
  }> {
    return requestJson("/api/join", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  sendMessage(tripId: string, body: string): Promise<SendMessageResponseDTO> {
    return requestJson(`/api/trips/${tripId}/messages`, {
      method: "POST",
      body: JSON.stringify({ body }),
      tripIdForDemoHeader: tripId,
    });
  },

  getWorkspace(tripId: string): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}`, {
      tripIdForDemoHeader: tripId,
    });
  },

  syncCheck(tripId: string, sinceEventVersion: number): Promise<SyncStatusDTO> {
    return requestJson(
      `/api/trips/${tripId}/sync?since=${encodeURIComponent(sinceEventVersion)}`,
      { tripIdForDemoHeader: tripId },
    );
  },

  updateTrip(tripId: string, input: UpdateTripInput): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  closeTrip(tripId: string): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/close`, {
      method: "POST",
      tripIdForDemoHeader: tripId,
    });
  },

  reopenTrip(tripId: string): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/reopen`, {
      method: "POST",
      tripIdForDemoHeader: tripId,
    });
  },

  async switchDemoActor(tripId: string, memberId: string): Promise<TripMemberDTO> {
    const res = await requestJson<{ member: TripMemberDTO }>(
      `/api/trips/${tripId}/demo-switch`,
      {
        method: "POST",
        body: JSON.stringify({ memberId }),
      },
    );
    setStoredDemoActorId(tripId, memberId);
    return res.member;
  },

  updateMember(
    tripId: string,
    memberId: string,
    input: UpdateMemberInput,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/members/${memberId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  addStop(tripId: string, input: CreateStopInput): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/stops`, {
      method: "POST",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  updateStop(
    tripId: string,
    stopId: string,
    input: UpdateStopInput,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/stops/${stopId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  deleteStop(
    tripId: string,
    stopId: string,
    input: DeleteStopInput,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/stops/${stopId}`, {
      method: "DELETE",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  reorderRoute(tripId: string, input: ReorderRouteInput): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/route/reorder`, {
      method: "PUT",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  updateLeg(
    tripId: string,
    legId: string,
    input: UpdateLegInput,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/legs/${legId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  convertTripType(
    tripId: string,
    input: ConvertTripTypeInput,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/route/trip-type`, {
      method: "POST",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  upsertLegVariant(
    tripId: string,
    legId: string,
    input: UpsertLegVariantInput,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/legs/${legId}/variants`, {
      method: "POST",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  deleteLegVariant(
    tripId: string,
    legId: string,
    variantId: string,
    expectedRouteVersion: number,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(
      `/api/trips/${tripId}/legs/${legId}/variants/${variantId}`,
      {
        method: "DELETE",
        body: JSON.stringify({ expectedRouteVersion }),
        tripIdForDemoHeader: tripId,
      },
    );
  },

  fetchStopGuide(tripId: string, stopId: string): Promise<StopGuideDTO> {
    return requestJson(`/api/trips/${tripId}/stops/${stopId}/guide`, {
      method: "POST",
      tripIdForDemoHeader: tripId,
    });
  },

  createExpense(tripId: string, input: CreateExpenseInput): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/expenses`, {
      method: "POST",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  updateExpense(
    tripId: string,
    expenseId: string,
    input: UpdateExpenseInput,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/expenses/${expenseId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  deleteExpense(tripId: string, expenseId: string): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/expenses/${expenseId}`, {
      method: "DELETE",
      tripIdForDemoHeader: tripId,
    });
  },

  getAnalytics(tripId: string): Promise<AnalyticsDTO> {
    return requestJson(`/api/trips/${tripId}/analytics`, {
      tripIdForDemoHeader: tripId,
    });
  },

  recordSettlement(
    tripId: string,
    input: RecordSettlementInput,
  ): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/settlement`, {
      method: "POST",
      body: JSON.stringify(input),
      tripIdForDemoHeader: tripId,
    });
  },

  voidSettlement(tripId: string, paymentId: string): Promise<TripWorkspaceDTO> {
    return requestJson(`/api/trips/${tripId}/settlement/${paymentId}`, {
      method: "DELETE",
      tripIdForDemoHeader: tripId,
    });
  },
};
