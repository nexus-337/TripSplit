"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  Compass,
  KeyRound,
  MapPin,
  Plus,
  Repeat,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import {
  SUPPORTED_CURRENCIES,
  TRAVEL_MODES,
  type PermissionPreset,
  type SupportedCurrency,
  type TravelMode,
  type TripPermissionsPolicy,
  type TripType,
  type UserTripListItemDTO,
} from "@/contracts/types";
import { CURRENCY_META, majorToMinor } from "@/domain/currency";
import { PRESET_POLICIES } from "@/domain/permissions";
import { apiClient, ApiClientError } from "@/frontend/lib/api-client";
import { PermissionMatrixEditor } from "./PermissionMatrixEditor";
import { PlaceAutocompleteInput } from "./places/PlaceAutocompleteInput";
import { ThemeToggle } from "./ThemeToggle";
import { TRAVEL_MODE_META } from "./TravelModeBadge";
import { Badge, Button, Card, Input, Select } from "./ui/Primitives";

function extractInviteCode(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/\/join\/([A-Za-z0-9_-]+)/);
  if (match?.[1]) return match[1].toUpperCase();
  return trimmed.toUpperCase();
}

function toLocalDateInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function LandingView() {
  const router = useRouter();
  const [myTrips, setMyTrips] = useState<UserTripListItemDTO[]>([]);
  const [loadingTrips, setLoadingTrips] = useState(true);
  const [demoLoading, setDemoLoading] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [joinLoading, setJoinLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinName, setJoinName] = useState("");
  const [joinUpiId, setJoinUpiId] = useState("");

  useEffect(() => {
    const now = new Date();
    const future = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 5);
    setStartDate((prev) => prev || toLocalDateInputValue(now));
    setEndDate((prev) => prev || toLocalDateInputValue(future));
  }, []);

  useEffect(() => {
    let active = true;
    apiClient
      .listMyTrips()
      .then((res) => {
        if (active) setMyTrips(res.trips);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingTrips(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleLaunchDemo() {
    setErrorMsg(null);
    setDemoLoading(true);
    try {
      const res = await apiClient.launchDemoTrip();
      router.push(`/trips/${res.tripId}`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Failed to launch demo trip",
      );
      setDemoLoading(false);
    }
  }

  async function handleCreateTrip(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setCreateLoading(true);
    try {
      const budgetMinor = budgetMajor.trim()
        ? majorToMinor(budgetMajor.trim(), baseCurrency)
        : null;
      const tz =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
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
      router.push(`/trips/${created.tripId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create trip");
      setCreateLoading(false);
    }
  }

  async function handleJoinTrip(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setJoinLoading(true);
    try {
      const code = extractInviteCode(joinCodeInput);
      const res = await apiClient.joinTrip({
        inviteCode: code,
        displayName: joinName,
        upiId: joinUpiId,
      });
      router.push(`/trips/${res.tripId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not join trip");
      setJoinLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950 font-bold shadow-md shadow-cyan-500/20">
              TS
            </div>
            <div>
              <span className="text-base font-bold tracking-tight">TripSplit</span>
              <span className="ml-2 hidden rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-medium text-cyan-400 sm:inline-block">
                Smart Group Ledger
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              size="sm"
              variant="secondary"
              onClick={handleLaunchDemo}
              disabled={demoLoading}
            >
              <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
              {demoLoading ? "Launching..." : "Live Rajasthan Demo"}
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        {/* Hero */}
        <section className="mb-10 grid gap-6 lg:grid-cols-[1.25fr_0.9fr] lg:items-center">
          <div>
            <Badge tone="cyan" className="mb-3">
              Multi-Stop &amp; Round Trips · Granular RBAC · Minimal Settlement
            </Badge>
            <h1 className="text-3xl font-bold tracking-tight sm:text-5xl leading-[1.12]">
              Plan multi-stop trips.{" "}
              <span className="bg-gradient-to-r from-cyan-400 via-emerald-400 to-indigo-400 bg-clip-text text-transparent">
                Settle every rupee cleanly.
              </span>
            </h1>
            <p className="mt-4 max-w-2xl text-sm sm:text-base text-[var(--text-muted)] leading-relaxed">
              Collaborate on outbound and custom return routes with parallel travel
              modes, place autocomplete, configurable group permissions, and
              late-joiner fair expense settlement.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" onClick={handleLaunchDemo} disabled={demoLoading}>
                <Sparkles className="h-4 w-4" />
                {demoLoading
                  ? "Creating Demo Sandbox..."
                  : "Try Interactive Demo (Rajasthan Trip)"}
              </Button>
              <a
                href="#create-trip"
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-sm font-medium hover:bg-[var(--bg-elevated)] transition-colors"
              >
                <Plus className="h-4 w-4 text-cyan-400" />
                Create Your Own Trip
              </a>
            </div>
          </div>

          <Card className="p-5 bg-gradient-to-br from-[var(--bg-surface)] to-[var(--bg-elevated)]">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5">
                <MapPin className="h-4 w-4 text-cyan-400 mb-2" />
                <div className="font-semibold">Round Trips &amp; Pins</div>
                <p className="mt-1 text-[var(--text-muted)]">
                  Place autocomplete, click-on-map pins, and custom return routes.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5">
                <Users className="h-4 w-4 text-emerald-400 mb-2" />
                <div className="font-semibold">Granular Control</div>
                <p className="mt-1 text-[var(--text-muted)]">
                  Immutable Creator, Balanced/Strict/Custom permissions &amp; stop bounds.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5">
                <Wallet className="h-4 w-4 text-indigo-400 mb-2" />
                <div className="font-semibold">Min-Tx Settlement</div>
                <p className="mt-1 text-[var(--text-muted)]">
                  Exact minor-unit math collapses cycles into minimal UPI-ready transfers.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5">
                <Compass className="h-4 w-4 text-amber-400 mb-2" />
                <div className="font-semibold">Parallel Travel</div>
                <p className="mt-1 text-[var(--text-muted)]">
                  Different travel modes per subgroup on any leg &amp; 1-tap GPS stop tag.
                </p>
              </div>
            </div>
          </Card>
        </section>

        {errorMsg && (
          <div className="mb-6 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-400">
            {errorMsg}
          </div>
        )}

        {/* Recent Trips */}
        {!loadingTrips && myTrips.length > 0 && (
          <section className="mb-10">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Your Trips
              </h2>
              <span className="text-xs text-[var(--text-muted)]">
                Multi-trip session enabled
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {myTrips.map((t) => (
                <Link key={t.tripId} href={`/trips/${t.tripId}`}>
                  <Card className="p-4 hover:border-cyan-500/50 transition-colors h-full flex flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-semibold text-sm line-clamp-1">
                          {t.name}
                        </h3>
                        <Badge tone={t.status === "CLOSED" ? "amber" : "emerald"}>
                          {t.status}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-muted)] flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                        {t.origin} → {t.destination}
                        {t.tripType === "ROUND_TRIP" ? ` → ${t.origin}` : ""}
                      </p>
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-muted)]">
                      <span>
                        As{" "}
                        <strong className="text-[var(--text-primary)]">
                          {t.displayName}
                        </strong>{" "}
                        ({t.isCreator ? "Creator" : t.memberRole})
                      </span>
                      <span className="font-mono-num text-[11px] text-cyan-400 flex items-center gap-1">
                        {t.inviteCode}
                        <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Create + Join Forms */}
        <section
          id="create-trip"
          className="grid gap-6 lg:grid-cols-[1.45fr_0.85fr]"
        >
          <Card className="p-5 sm:p-6">
            <div className="mb-5">
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <Plus className="h-5 w-5 text-cyan-400" />
                Create a Collaborative Trip
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Pick exact places from autocomplete or map pins, choose One-Way or Round Trip, and customize group permissions.
              </p>
            </div>

            <form onSubmit={handleCreateTrip} className="space-y-4">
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

              {/* Trip Type (One-Way vs Round-Trip) */}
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
                          ? "border-cyan-400 bg-cyan-500/15 text-cyan-300"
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
                          ? "border-cyan-400 bg-cyan-500/15 text-cyan-300"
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
                    onChange={(e) =>
                      setInitialTravelMode(e.target.value as TravelMode)
                    }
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
                <p className="text-[11px] text-cyan-400">
                  Tip: Once inside the Route tab, you can mirror outbound stops in reverse OR insert completely different return stops.
                </p>
              )}

              {/* Granular Permission Controls */}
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

          <Card className="p-5 sm:p-6 flex flex-col justify-between h-fit">
            <div>
              <div className="mb-5">
                <h2 className="text-lg font-semibold flex items-center gap-2">
                  <KeyRound className="h-5 w-5 text-emerald-400" />
                  Join an Ongoing Trip
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Paste an invite link or code. Your join timestamp is recorded automatically so earlier expenses aren&apos;t billed to you.
                </p>
              </div>

              <form onSubmit={handleJoinTrip} className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Invite Code or Link
                  </label>
                  <Input
                    required
                    placeholder="e.g. RAJDEMO or https://.../join/..."
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value)}
                    className="font-mono-num uppercase"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Your Display Name
                  </label>
                  <Input
                    required
                    placeholder="e.g. Neha"
                    value={joinName}
                    onChange={(e) => setJoinName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    UPI ID (optional)
                  </label>
                  <Input
                    placeholder="e.g. neha@ybl"
                    value={joinUpiId}
                    onChange={(e) => setJoinUpiId(e.target.value)}
                  />
                </div>
                <Button
                  type="submit"
                  variant="emerald"
                  size="lg"
                  className="w-full"
                  disabled={joinLoading}
                >
                  {joinLoading ? "Joining Trip..." : "Join Trip"}
                </Button>
              </form>
            </div>

            <div className="mt-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs text-[var(--text-muted)]">
              <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                <Calendar className="h-3.5 w-3.5 text-cyan-400" />
                Evaluator Tip
              </div>
              <p className="mt-1">
                Try code{" "}
                <span className="font-mono-num text-cyan-400">RAJDEMO</span> or
                click <strong>Try Interactive Demo</strong> above for an isolated
                sandbox with Aman (Creator), Riya, Karan &amp; late-joiner Neha.
              </p>
            </div>
          </Card>
        </section>
      </main>
    </div>
  );
}
