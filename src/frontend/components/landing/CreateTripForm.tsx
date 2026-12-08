"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Repeat } from "lucide-react";
import {
  SUPPORTED_CURRENCIES,
  TRAVEL_MODES,
  type PermissionPreset,
  type SupportedCurrency,
  type TravelMode,
  type TripPermissionsPolicy,
  type TripType,
} from "@/contracts/types";
import { CURRENCY_META, majorToMinor } from "@/domain/currency";
import { isValidIanaTimeZone } from "@/domain/eligibility";
import { PRESET_POLICIES } from "@/domain/permissions";
import { apiClient, clearCachedTrips } from "@/frontend/lib/api-client";
import { toLocalDateInputValue } from "@/frontend/lib/format";
import { PermissionMatrixEditor } from "../PermissionMatrixEditor";
import { PlaceAutocompleteInput } from "../places/PlaceAutocompleteInput";
import { TRAVEL_MODE_META } from "../TravelModeBadge";
import { Button, Card, Input, Select } from "../ui/Primitives";

export function CreateTripForm({
  onError,
}: {
  onError: (msg: string | null) => void;
}) {
  const router = useRouter();
  const [tripName, setTripName] = useState("");
  const [origin, setOrigin] = useState("");
  const [originCoords, setOriginCoords] = useState<{
    lat: number | null;
    lng: number | null;
  }>({ lat: null, lng: null });
  const [destination, setDestination] = useState("");
  const [destCoords, setDestCoords] = useState<{
    lat: number | null;
    lng: number | null;
  }>({ lat: null, lng: null });
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [baseCurrency, setBaseCurrency] = useState<SupportedCurrency>("INR");
  const [tripType, setTripType] = useState<TripType>("ONE_WAY");
  const [initialTravelMode, setInitialTravelMode] = useState<TravelMode>("TRAIN");
  const [returnTravelMode, setReturnTravelMode] = useState<TravelMode>("TRAIN");
  const [permissionPreset, setPermissionPreset] =
    useState<PermissionPreset>("BALANCED");
  const [permissionsPolicy, setPermissionsPolicy] =
    useState<TripPermissionsPolicy>(PRESET_POLICIES.BALANCED);
  const [budgetMajor, setBudgetMajor] = useState("");
  const [creatorName, setCreatorName] = useState("");
  const [creatorUpiId, setCreatorUpiId] = useState("");
  const [createLoading, setCreateLoading] = useState(false);

  useEffect(() => {
    const now = new Date();
    const future = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 5);
    setStartDate((prev) => prev || toLocalDateInputValue(now));
    setEndDate((prev) => prev || toLocalDateInputValue(future));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onError(null);
    setCreateLoading(true);
    try {
      let budgetMinor: number | null = null;
      if (budgetMajor.trim()) {
        const rawBudget = majorToMinor(budgetMajor.trim(), baseCurrency);
        if (rawBudget <= 0) {
          onError("Trip budget must be greater than zero, or leave blank.");
          setCreateLoading(false);
          return;
        }
        budgetMinor = rawBudget;
      }
      const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const tz =
        detectedTz && isValidIanaTimeZone(detectedTz)
          ? detectedTz
          : "Asia/Kolkata";
      const created = await apiClient.createTrip({
        name: tripName,
        origin,
        destination,
        originLat: originCoords.lat,
        originLng: originCoords.lng,
        destinationLat: destCoords.lat,
        destinationLng: destCoords.lng,
        startDate,
        endDate,
        baseCurrency,
        timezone: tz,
        tripType,
        returnTravelMode,
        permissionPreset,
        permissionsPolicy,
        budgetMinor,
        initialTravelMode,
        creatorName,
        creatorUpiId,
      });
      clearCachedTrips();
      router.push(`/trips/${created.tripId}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not create trip");
      setCreateLoading(false);
    }
  }

  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-5">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Plus className="h-5 w-5 text-cyan-400" />
          Create a Collaborative Trip
        </h2>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">
          Pick exact places from autocomplete or map pins, choose One-Way or Round
          Trip, and customize group permissions.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Trip Name
          </label>
          <Input
            required
            placeholder="e.g. Rajasthan Winter Loop"
            value={tripName}
            onChange={(e) => setTripName(e.target.value)}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Origin City / Place
            </label>
            <PlaceAutocompleteInput
              required
              placeholder="Type city e.g. Delhi"
              value={origin}
              lat={originCoords.lat}
              lng={originCoords.lng}
              onChangeText={(text) => {
                setOrigin(text);
                setOriginCoords({ lat: null, lng: null });
              }}
              onSelectPlace={(p) => {
                setOrigin(p.shortName);
                setOriginCoords({ lat: p.lat, lng: p.lng });
              }}
              onPickCoords={(c) => setOriginCoords(c)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Destination City / Place
            </label>
            <PlaceAutocompleteInput
              required
              placeholder="Type city e.g. Udaipur"
              value={destination}
              lat={destCoords.lat}
              lng={destCoords.lng}
              onChangeText={(text) => {
                setDestination(text);
                setDestCoords({ lat: null, lng: null });
              }}
              onSelectPlace={(p) => {
                setDestination(p.shortName);
                setDestCoords({ lat: p.lat, lng: p.lng });
              }}
              onPickCoords={(c) => setDestCoords(c)}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Trip Journey Type
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTripType("ONE_WAY")}
                className={`h-10 rounded-xl border px-3 text-xs font-medium cursor-pointer ${
                  tripType === "ONE_WAY"
                    ? "border-cyan-400 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                }`}
              >
                One-Way
              </button>
              <button
                type="button"
                onClick={() => setTripType("ROUND_TRIP")}
                className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-medium cursor-pointer ${
                  tripType === "ROUND_TRIP"
                    ? "border-cyan-400 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                }`}
              >
                <Repeat className="h-3.5 w-3.5" />
                Round Trip
              </button>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Base Currency
            </label>
            <Select
              value={baseCurrency}
              onChange={(e) =>
                setBaseCurrency(e.target.value as SupportedCurrency)
              }
            >
              {SUPPORTED_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code} ({CURRENCY_META[code].symbol}) — {CURRENCY_META[code].name}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Start Date
            </label>
            <Input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              End Date
            </label>
            <Input
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Budget ({CURRENCY_META[baseCurrency].symbol}, opt.)
            </label>
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="e.g. 25000"
              value={budgetMajor}
              onChange={(e) => setBudgetMajor(e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Outbound Mode ({origin || "Origin"} → {destination || "Destination"})
            </label>
            <Select
              value={initialTravelMode}
              onChange={(e) => setInitialTravelMode(e.target.value as TravelMode)}
            >
              {TRAVEL_MODES.map((m) => (
                <option key={m} value={m}>
                  {TRAVEL_MODE_META[m].label}
                </option>
              ))}
            </Select>
          </div>

          {tripType === "ROUND_TRIP" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Return Mode ({destination || "Dest"} → {origin || "Home"})
              </label>
              <Select
                value={returnTravelMode}
                onChange={(e) =>
                  setReturnTravelMode(e.target.value as TravelMode)
                }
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

        {tripType === "ROUND_TRIP" && (
          <p className="text-[11px] text-cyan-600 dark:text-cyan-400">
            Tip: Once inside the Route tab, you can mirror outbound stops in
            reverse OR insert completely different return stops.
          </p>
        )}

        <PermissionMatrixEditor
          preset={permissionPreset}
          policy={permissionsPolicy}
          onChangePreset={setPermissionPreset}
          onChangePolicy={setPermissionsPolicy}
        />

        <div className="grid gap-3 sm:grid-cols-2 border-t border-[var(--border-subtle)] pt-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Your Display Name (Immutable Trip Creator)
            </label>
            <Input
              required
              placeholder="e.g. Aman"
              value={creatorName}
              onChange={(e) => setCreatorName(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Your UPI ID (optional, for settlement QR)
            </label>
            <Input
              placeholder="e.g. aman@okicici"
              value={creatorUpiId}
              onChange={(e) => setCreatorUpiId(e.target.value)}
            />
          </div>
        </div>

        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={createLoading}
        >
          {createLoading ? "Creating Trip..." : "Create Trip & Get Invite Link"}
        </Button>
      </form>
    </Card>
  );
}
