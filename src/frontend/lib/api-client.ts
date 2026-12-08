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

function buildRequestSignal(externalSignal?: AbortSignal | null): AbortSignal | undefined {
  if (typeof AbortSignal === "undefined" || typeof AbortSignal.timeout !== "function") {
    return externalSignal ?? undefined;
  }
  const timeoutSignal = AbortSignal.timeout(15_000);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  return externalSignal;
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
    signal: buildRequestSignal(options?.signal),
    headers,
    cache: "no-store",
  });

  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      payload = await res.json();
    } catch {
      // Ignore non-JSON error responses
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

function tripJson<T>(
  tripId: string,
  suffix = "",
  options?: RequestInit & { jsonBody?: unknown },
): Promise<T> {
  const { jsonBody, ...rest } = options ?? {};
  return requestJson<T>(`/api/trips/${tripId}${suffix}`, {
    ...rest,
    ...(jsonBody !== undefined ? { body: JSON.stringify(jsonBody) } : {}),
    tripIdForDemoHeader: tripId,
  });
}

export const apiClient = {
  async suggestPlaces(
    query: string,
    signal?: AbortSignal,
  ): Promise<PlaceSuggestionDTO[]> {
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
    return tripJson(tripId, "/messages", {
      method: "POST",
      jsonBody: { body },
    });
  },

  getWorkspace(tripId: string): Promise<TripWorkspaceDTO> {
    return tripJson(tripId);
  },

  syncCheck(tripId: string, sinceEventVersion: number): Promise<SyncStatusDTO> {
    return tripJson(
      tripId,
      `/sync?since=${encodeURIComponent(sinceEventVersion)}`,
    );
  },

  updateTrip(tripId: string, input: UpdateTripInput): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, "", { method: "PATCH", jsonBody: input });
  },

  closeTrip(tripId: string): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, "/close", { method: "POST" });
  },

  reopenTrip(tripId: string): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, "/reopen", { method: "POST" });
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
    return tripJson(tripId, `/members/${memberId}`, {
      method: "PATCH",
      jsonBody: input,
    });
  },

  addStop(tripId: string, input: CreateStopInput): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, "/stops", { method: "POST", jsonBody: input });
  },

  updateStop(
    tripId: string,
    stopId: string,
    input: UpdateStopInput,
  ): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, `/stops/${stopId}`, {
      method: "PATCH",
      jsonBody: input,
    });
  },

  deleteStop(
    tripId: string,
    stopId: string,
    input: DeleteStopInput,
  ): Promise<TripWorkspaceDTO> {
    const qs = new URLSearchParams({
      expectedRouteVersion: String(input.expectedRouteVersion),
      ...(input.bridgedTravelMode
        ? { bridgedTravelMode: input.bridgedTravelMode }
        : {}),
    });
    return tripJson(tripId, `/stops/${stopId}?${qs.toString()}`, {
      method: "DELETE",
    });
  },

  reorderRoute(tripId: string, input: ReorderRouteInput): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, "/route/reorder", { method: "PUT", jsonBody: input });
  },

  updateLeg(
    tripId: string,
    legId: string,
    input: UpdateLegInput,
  ): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, `/legs/${legId}`, { method: "PATCH", jsonBody: input });
  },

  convertTripType(
    tripId: string,
    input: ConvertTripTypeInput,
  ): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, "/route/trip-type", {
      method: "POST",
      jsonBody: input,
    });
  },

  upsertLegVariant(
    tripId: string,
    legId: string,
    input: UpsertLegVariantInput,
  ): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, `/legs/${legId}/variants`, {
      method: "POST",
      jsonBody: input,
    });
  },

  deleteLegVariant(
    tripId: string,
    legId: string,
    variantId: string,
    expectedRouteVersion: number,
  ): Promise<TripWorkspaceDTO> {
    const qs = new URLSearchParams({
      expectedRouteVersion: String(expectedRouteVersion),
    });
    return tripJson(
      tripId,
      `/legs/${legId}/variants/${variantId}?${qs.toString()}`,
      { method: "DELETE" },
    );
  },

  fetchStopGuide(tripId: string, stopId: string): Promise<StopGuideDTO> {
    return tripJson(tripId, `/stops/${stopId}/guide`, { method: "POST" });
  },

  createExpense(tripId: string, input: CreateExpenseInput): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, "/expenses", { method: "POST", jsonBody: input });
  },

  updateExpense(
    tripId: string,
    expenseId: string,
    input: UpdateExpenseInput,
  ): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, `/expenses/${expenseId}`, {
      method: "PATCH",
      jsonBody: input,
    });
  },

  deleteExpense(tripId: string, expenseId: string): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, `/expenses/${expenseId}`, { method: "DELETE" });
  },

  getAnalytics(tripId: string): Promise<AnalyticsDTO> {
    return tripJson(tripId, "/analytics");
  },

  recordSettlement(
    tripId: string,
    input: RecordSettlementInput,
  ): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, "/settlement", { method: "POST", jsonBody: input });
  },

  voidSettlement(tripId: string, paymentId: string): Promise<TripWorkspaceDTO> {
    return tripJson(tripId, `/settlement/${paymentId}`, { method: "DELETE" });
  },
};
