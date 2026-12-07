"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Lock,
  Sparkles,
} from "lucide-react";
import {
  MAX_FX_RATE_MICROS,
  MAX_MONEY_MINOR,
} from "@/contracts/schemas";
import {
  EXPENSE_CATEGORIES,
  SPLIT_TYPES,
  SUPPORTED_CURRENCIES,
  type ExpenseCategory,
  type ExpenseDTO,
  type IncurredPrecision,
  type SplitType,
  type SupportedCurrency,
  type TripWorkspaceDTO,
} from "@/contracts/types";
import {
  CURRENCY_META,
  convertMinorToBase,
  formatCurrency,
  getDefaultFxRate,
  majorToMinor,
  microsToRate,
  minorToMajorString,
  rateToMicros,
} from "@/domain/currency";
import {
  evaluateMemberEligibility,
  formatLocalDateInZone,
  formatLocalTimeInZone,
  localDateTimeToUtcIso,
} from "@/domain/eligibility";
import { computeExpenseSplits } from "@/domain/finance";
import { evaluateTripPermissions } from "@/domain/permissions";
import { findNearestStop } from "@/domain/route";
import {
  apiClient,
  ApiClientError,
  broadcastTripUpdate,
} from "@/frontend/lib/api-client";
import { CATEGORY_META } from "../TravelModeBadge";
import { Badge, Button, Input, Modal, Select } from "../ui/Primitives";

export function ExpenseModal({
  open,
  onClose,
  workspace,
  editingExpense,
  onWorkspaceUpdated,
  onRefreshLatest,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  workspace: TripWorkspaceDTO;
  editingExpense: ExpenseDTO | null;
  onWorkspaceUpdated: (next: TripWorkspaceDTO) => void;
  onRefreshLatest: () => Promise<void>;
  onNotify: (msg: string, tone?: "info" | "error") => void;
}) {
  const { trip, members, stops, legs, currentMember } = workspace;
  const perms = evaluateTripPermissions({
    tripStatus: trip.status,
    preset: trip.permissionPreset,
    policy: trip.permissionsPolicy,
    member: currentMember,
  });

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<ExpenseCategory>("FOOD");
  const [amountInput, setAmountInput] = useState("");
  const [originalCurrency, setOriginalCurrency] = useState<SupportedCurrency>(
    trip.baseCurrency,
  );
  const [fxRateInput, setFxRateInput] = useState("1");
  const [dateStr, setDateStr] = useState(() =>
    formatLocalDateInZone(new Date(), trip.timezone),
  );
  const [timeStr, setTimeStr] = useState(() =>
    formatLocalTimeInZone(new Date(), trip.timezone),
  );
  const [precision, setPrecision] = useState<IncurredPrecision>("TIMESTAMP");
  const [isAdvanceFixed, setIsAdvanceFixed] = useState(false);
  const [paidByMemberId, setPaidByMemberId] = useState(
    currentMember?.id ?? members[0]?.id ?? "",
  );
  const [stopId, setStopId] = useState<string>("");
  const [splitType, setSplitType] = useState<SplitType>("EQUAL");
  const [notes, setNotes] = useState("");

  const [selectedMap, setSelectedMap] = useState<Record<string, boolean>>({});
  const touchedParticipantsRef = useRef(false);
  const [exactInputs, setExactInputs] = useState<Record<string, string>>({});
  const [pctInputs, setPctInputs] = useState<Record<string, string>>({});
  const [shareInputs, setShareInputs] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const stopOrderById = useMemo(
    () => new Map(stops.map((s) => [s.id, s.orderIndex])),
    [stops],
  );

  const incurredAtIso = useMemo(
    () =>
      localDateTimeToUtcIso(
        dateStr || formatLocalDateInZone(new Date(), trip.timezone),
        precision === "DATE" ? "12:00" : timeStr,
        trip.timezone,
      ),
    [dateStr, timeStr, precision, trip.timezone],
  );

  useEffect(() => {
    if (!open) return;
    setFormError(null);

    if (editingExpense) {
      touchedParticipantsRef.current = true;
      setTitle(editingExpense.title);
      setCategory(editingExpense.category);
      setOriginalCurrency(editingExpense.originalCurrency);
      setAmountInput(
        minorToMajorString(
          editingExpense.originalAmountMinor,
          editingExpense.originalCurrency,
        ),
      );
      setFxRateInput(String(microsToRate(editingExpense.fxRateMicros)));
      const d = new Date(editingExpense.incurredAt);
      setDateStr(formatLocalDateInZone(d, trip.timezone));
      setTimeStr(formatLocalTimeInZone(d, trip.timezone));
      setPrecision(editingExpense.incurredPrecision);
      setIsAdvanceFixed(editingExpense.isAdvanceFixed);
      setPaidByMemberId(editingExpense.paidByMemberId);
      setStopId(editingExpense.stopId ?? "");
      setSplitType(editingExpense.splitType);
      setNotes(editingExpense.notes ?? "");

      const sel: Record<string, boolean> = {};
      const ex: Record<string, string> = {};
      const pct: Record<string, string> = {};
      const sh: Record<string, string> = {};
      for (const m of members) {
        const sp = editingExpense.splits.find((s) => s.memberId === m.id);
        sel[m.id] = Boolean(sp);
        ex[m.id] = sp
          ? minorToMajorString(sp.shareAmountMinor, trip.baseCurrency)
          : "";
        pct[m.id] =
          sp &&
          editingExpense.splitType === "PERCENTAGE" &&
          sp.rawWeightOrBps != null
            ? (sp.rawWeightOrBps / 100).toFixed(2)
            : "";
        sh[m.id] =
          sp && editingExpense.splitType === "SHARES" && sp.rawWeightOrBps != null
            ? String(sp.rawWeightOrBps / 100)
            : "1";
      }
      setSelectedMap(sel);
      setExactInputs(ex);
      setPctInputs(pct);
      setShareInputs(sh);
      return;
    }

    const now = new Date();
    const todayStr = formatLocalDateInZone(now, trip.timezone);
    const nowTime = formatLocalTimeInZone(now, trip.timezone);
    const nowIso = now.toISOString();

    touchedParticipantsRef.current = false;
    setTitle("");
    setCategory("FOOD");
    setOriginalCurrency(trip.baseCurrency);
    setAmountInput("");
    setFxRateInput("1");
    setDateStr(todayStr);
    setTimeStr(nowTime);
    setPrecision("TIMESTAMP");
    setIsAdvanceFixed(false);
    setPaidByMemberId(currentMember?.id ?? members[0]?.id ?? "");
    setStopId("");
    setSplitType("EQUAL");
    setNotes("");

    const sel: Record<string, boolean> = {};
    const sh: Record<string, string> = {};
    for (const m of members) {
      const elig = evaluateMemberEligibility(m, {
        incurredAt: nowIso,
        incurredPrecision: "TIMESTAMP",
        timeZone: trip.timezone,
      });
      sel[m.id] = elig.eligible;
      sh[m.id] = "1";
    }
    setSelectedMap(sel);
    setExactInputs({});
    setPctInputs({});
    setShareInputs(sh);
  }, [
    open,
    editingExpense,
    members,
    currentMember,
    trip.baseCurrency,
    trip.timezone,
  ]);

  const eligibilityByMember = useMemo(() => {
    const expenseStopOrderIndex = stopId
      ? (stopOrderById.get(stopId) ?? null)
      : null;
    const map = new Map<string, ReturnType<typeof evaluateMemberEligibility>>();
    for (const m of members) {
      map.set(
        m.id,
        evaluateMemberEligibility(m, {
          incurredAt: incurredAtIso,
          incurredPrecision: precision,
          timeZone: trip.timezone,
          expenseStopOrderIndex,
          stopOrderById,
        }),
      );
    }
    return map;
  }, [members, incurredAtIso, precision, trip.timezone, stopId, stopOrderById]);

  function applyEligibleDefaults() {
    touchedParticipantsRef.current = false;
    const nextSel: Record<string, boolean> = {};
    for (const m of members) {
      nextSel[m.id] = eligibilityByMember.get(m.id)?.eligible ?? true;
    }
    setSelectedMap(nextSel);
  }

  useEffect(() => {
    if (!open || editingExpense) return;
    if (!touchedParticipantsRef.current) {
      applyEligibleDefaults();
      return;
    }
    // Preserve manual participant selections when date/time/stop changes;
    // only auto-uncheck members who became ineligible if user cannot override.
    if (!perms.canOverrideEligibility) {
      setSelectedMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const m of members) {
          const isElig = eligibilityByMember.get(m.id)?.eligible ?? true;
          if (!isElig && next[m.id]) {
            next[m.id] = false;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateStr, timeStr, precision, stopId]);

  function handleDetectNearestStop() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      onNotify("Browser geolocation is unavailable on this device.", "error");
      return;
    }
    setDetectingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const match = findNearestStop({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          stops,
          tripStartDate: trip.startDate,
          tripEndDate: trip.endDate,
          referenceInstant: new Date(incurredAtIso),
          maxDistanceKm: 100,
        });
        setDetectingGps(false);
        if (!match) {
          onNotify("No trip stop within 100 km of your current location.");
          return;
        }
        setStopId(match.stop.id);
        onNotify(
          `Tagged nearest stop: ${match.stop.name} (${match.distanceKm.toFixed(1)} km)`,
        );
      },
      () => {
        setDetectingGps(false);
        onNotify("Location permission denied or unavailable.", "error");
      },
      { enableHighAccuracy: false, timeout: 6000 },
    );
  }

  // Parallel leg subgroup suggestions when a stop is chosen for TRANSPORT
  const matchingLegWithVariants = useMemo(() => {
    if (!stopId) return null;
    return (
      legs.find(
        (l) =>
          (l.fromStopId === stopId || l.toStopId === stopId) &&
          l.variants.length > 0,
      ) ?? null
    );
  }, [legs, stopId]);

  function selectMemberSubset(memberIds: string[]) {
    touchedParticipantsRef.current = true;
    const allowed = new Set(memberIds);
    const nextSel: Record<string, boolean> = {};
    for (const m of members) {
      const elig = eligibilityByMember.get(m.id)?.eligible ?? true;
      nextSel[m.id] = allowed.has(m.id) && (elig || perms.canOverrideEligibility);
    }
    setSelectedMap(nextSel);
  }

  function handleCurrencyChange(nextCurrency: SupportedCurrency) {
    setOriginalCurrency(nextCurrency);
    setFxRateInput(String(getDefaultFxRate(nextCurrency, trip.baseCurrency)));
  }

  const parsedAmountState = useMemo(() => {
    try {
      if (!amountInput.trim()) return { valid: null, error: null as string | null };
      const origMinor = majorToMinor(amountInput.trim(), originalCurrency);
      if (origMinor <= 0) {
        return { valid: null, error: "Enter a positive amount." };
      }
      if (origMinor > MAX_MONEY_MINOR) {
        return {
          valid: null,
          error: "Amount exceeds the maximum supported limit.",
        };
      }
      const rateNum =
        originalCurrency === trip.baseCurrency ? 1 : Number(fxRateInput || "0");
      if (!Number.isFinite(rateNum) || rateNum <= 0) {
        return { valid: null, error: "Enter a valid positive FX rate." };
      }
      const fxMicros = rateToMicros(rateNum);
      if (fxMicros > MAX_FX_RATE_MICROS) {
        return {
          valid: null,
          error: "FX rate exceeds the maximum supported limit.",
        };
      }
      const baseMinor = convertMinorToBase({
        originalAmountMinor: origMinor,
        originalCurrency,
        baseCurrency: trip.baseCurrency,
        fxRateMicros: fxMicros,
      });
      if (baseMinor <= 0) {
        return {
          valid: null,
          error: `Converted amount rounds to 0 in ${trip.baseCurrency}. Increase amount or FX rate.`,
        };
      }
      if (!Number.isSafeInteger(baseMinor) || baseMinor > MAX_MONEY_MINOR) {
        return {
          valid: null,
          error: `Converted ${trip.baseCurrency} amount exceeds the maximum supported limit.`,
        };
      }
      return { valid: { origMinor, fxMicros, baseMinor }, error: null };
    } catch {
      return {
        valid: null,
        error: "Enter a valid positive amount and FX rate.",
      };
    }
  }, [amountInput, originalCurrency, fxRateInput, trip.baseCurrency]);

  const parsedAmounts = parsedAmountState.valid;

  const selectedMembers = useMemo(
    () => members.filter((m) => selectedMap[m.id]),
    [members, selectedMap],
  );

  const liveSplitPreview = useMemo(() => {
    if (!parsedAmounts || selectedMembers.length === 0) {
      return { splits: null, error: null as string | null };
    }
    try {
      const participants = selectedMembers.map((m) => {
        if (splitType === "EXACT") {
          const val = exactInputs[m.id]?.trim() || "0";
          return {
            memberId: m.id,
            exactAmountMinor: majorToMinor(val, trip.baseCurrency),
          };
        }
        if (splitType === "PERCENTAGE") {
          const pctVal = Number(pctInputs[m.id] || "0");
          return {
            memberId: m.id,
            rawWeightOrBps: Math.round(pctVal * 100),
          };
        }
        if (splitType === "SHARES") {
          const shVal = Number(shareInputs[m.id] || "1");
          return {
            memberId: m.id,
            rawWeightOrBps: Math.round(shVal * 100),
          };
        }
        return { memberId: m.id };
      });

      const computed = computeExpenseSplits({
        totalAmountMinor: parsedAmounts.baseMinor,
        splitType,
        participants,
      });
      return {
        splits: new Map(computed.map((s) => [s.memberId, s.shareAmountMinor])),
        error: null,
      };
    } catch (err) {
      return {
        splits: null,
        error: err instanceof Error ? err.message : "Invalid split values",
      };
    }
  }, [
    parsedAmounts,
    selectedMembers,
    splitType,
    exactInputs,
    pctInputs,
    shareInputs,
    trip.baseCurrency,
  ]);

  function fillEqualExactOrPct() {
    if (selectedMembers.length === 0) return;
    if (splitType === "PERCENTAGE") {
      const n = selectedMembers.length;
      const baseBps = Math.floor(10_000 / n);
      let rem = 10_000 - baseBps * n;
      const next: Record<string, string> = {};
      for (const m of selectedMembers) {
        const bps = baseBps + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
        next[m.id] = (bps / 100).toFixed(2);
      }
      setPctInputs((prev) => ({ ...prev, ...next }));
    } else if (splitType === "EXACT" && parsedAmounts) {
      const equal = computeExpenseSplits({
        totalAmountMinor: parsedAmounts.baseMinor,
        splitType: "EQUAL",
        participants: selectedMembers.map((m) => ({ memberId: m.id })),
      });
      const next: Record<string, string> = {};
      for (const s of equal) {
        next[s.memberId] = minorToMajorString(s.shareAmountMinor, trip.baseCurrency);
      }
      setExactInputs((prev) => ({ ...prev, ...next }));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!parsedAmounts) {
      setFormError(
        parsedAmountState.error ?? "Enter a valid positive amount and FX rate.",
      );
      return;
    }
    if (selectedMembers.length === 0) {
      setFormError("Select at least one participant to split among.");
      return;
    }
    if (!perms.canOverrideEligibility) {
      const blockedSelected = selectedMembers.find(
        (m) => !(eligibilityByMember.get(m.id)?.eligible ?? true),
      );
      if (blockedSelected) {
        setFormError(
          `${blockedSelected.displayName} is not eligible for this expense date/stop. Uncheck them or click "Reset to eligible" to save.`,
        );
        return;
      }
    }
    if (liveSplitPreview.error) {
      setFormError(liveSplitPreview.error);
      return;
    }

    const participants = selectedMembers.map((m) => {
      const elig = eligibilityByMember.get(m.id);
      const isOverride = elig ? !elig.eligible : false;

      if (splitType === "EXACT") {
        return {
          memberId: m.id,
          exactAmountMinor: majorToMinor(
            exactInputs[m.id]?.trim() || "0",
            trip.baseCurrency,
          ),
          isAdminOverride: isOverride,
        };
      }
      if (splitType === "PERCENTAGE") {
        return {
          memberId: m.id,
          rawWeightOrBps: Math.round(Number(pctInputs[m.id] || "0") * 100),
          isAdminOverride: isOverride,
        };
      }
      if (splitType === "SHARES") {
        return {
          memberId: m.id,
          rawWeightOrBps: Math.round(Number(shareInputs[m.id] || "1") * 100),
          isAdminOverride: isOverride,
        };
      }
      return { memberId: m.id, isAdminOverride: isOverride };
    });

    const payload = {
      title,
      category,
      originalAmountMinor: parsedAmounts.origMinor,
      originalCurrency,
      fxRateMicros: parsedAmounts.fxMicros,
      incurredAt: incurredAtIso,
      incurredPrecision: precision,
      isAdvanceFixed,
      paidByMemberId,
      splitType,
      stopId: stopId || null,
      notes: notes.trim() || null,
      participants,
    };

    setSubmitting(true);
    try {
      const next = editingExpense
        ? await apiClient.updateExpense(trip.id, editingExpense.id, {
            ...payload,
            expectedVersion: editingExpense.version,
          })
        : await apiClient.createExpense(trip.id, payload);

      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify(editingExpense ? "Expense updated" : `Added "${title}"`);
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 409) {
        await onRefreshLatest();
        onNotify(err.message, "info");
        onClose();
      } else {
        setFormError(
          err instanceof Error ? err.message : "Could not save expense",
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingExpense ? "Edit Expense" : "Quick Add Expense"}
      subtitle="Eligibility evaluates join/exit dates and stop bounds automatically."
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-400">
            {formError}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-[1.2fr_0.9fr]">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Expense Title
            </label>
            <Input
              required
              placeholder="e.g. Jaipur Dinner, Scooter Rental, Train Tickets"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-[1fr_92px] gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Amount ({CURRENCY_META[originalCurrency].symbol})
              </label>
              <Input
                required
                type="number"
                min="0"
                step={CURRENCY_META[originalCurrency].decimals === 0 ? "1" : "any"}
                placeholder="0.00"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="font-mono-num text-base font-semibold"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Currency
              </label>
              <Select
                value={originalCurrency}
                onChange={(e) =>
                  handleCurrencyChange(e.target.value as SupportedCurrency)
                }
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </div>

        {originalCurrency !== trip.baseCurrency && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/30 bg-cyan-500/8 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-[var(--text-muted)]">
                1 {originalCurrency} =
              </span>
              <Input
                type="number"
                step="any"
                min="0.000001"
                value={fxRateInput}
                onChange={(e) => setFxRateInput(e.target.value)}
                className="h-8 w-24 font-mono-num"
              />
              <span className="font-medium">{trip.baseCurrency}</span>
            </div>
            <div className="font-mono-num font-semibold text-cyan-400">
              Converted:{" "}
              {parsedAmounts
                ? formatCurrency(parsedAmounts.baseMinor, trip.baseCurrency)
                : "—"}
            </div>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
            Category
          </label>
          <div className="flex flex-wrap gap-1.5">
            {EXPENSE_CATEGORIES.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "border-cyan-400 bg-cyan-500/15 text-cyan-300"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {CATEGORY_META[cat].label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Paid By
            </label>
            <Select
              value={paidByMemberId}
              onChange={(e) => setPaidByMemberId(e.target.value)}
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName} {m.status === "LEFT" ? "(Left)" : ""}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Route Stop (optional)
            </label>
            <div className="flex gap-1.5">
              <Select value={stopId} onChange={(e) => setStopId(e.target.value)}>
                <option value="">General / No specific stop</option>
                {stops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.orderIndex + 1}. {s.name}
                    {trip.tripType === "ROUND_TRIP"
                      ? ` · ${s.legPhase === "RETURN" ? "Return" : "Outbound"}`
                      : ""}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                onClick={handleDetectNearestStop}
                disabled={detectingGps}
                title="Auto-tag nearest stop within 100 km via GPS"
                className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-cyan-400 hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Compass className="h-3.5 w-3.5" />
                {detectingGps ? "..." : "Nearest"}
              </button>
            </div>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Expense Date ({trip.timezone})
            </label>
            <Input
              type="date"
              required
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Time {precision === "DATE" ? "(Whole day)" : ""}
            </label>
            <Input
              type="time"
              disabled={precision === "DATE"}
              value={timeStr}
              onChange={(e) => setTimeStr(e.target.value)}
            />
          </div>

          <button
            type="button"
            onClick={() =>
              setPrecision((p) => (p === "TIMESTAMP" ? "DATE" : "TIMESTAMP"))
            }
            className="h-10 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {precision === "DATE" ? "Mode: Date Only" : "Mode: Exact Time"}
          </button>
        </div>

        <label className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 px-3 py-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={isAdvanceFixed}
            onChange={(e) => setIsAdvanceFixed(e.target.checked)}
            className="h-4 w-4 accent-cyan-500"
          />
          <span>
            <strong>Advance / Fixed Booking Cost</strong>{" "}
            <span className="text-[var(--text-muted)]">
              (hotel, train tickets, or cab pre-booked for selected members)
            </span>
          </span>
        </label>

        {/* Parallel travel subgroup quick filter */}
        {matchingLegWithVariants && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-[11px]">
            <span className="font-medium text-indigo-300">
              Parallel travel detected:
            </span>
            {matchingLegWithVariants.variants.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => selectMemberSubset(v.memberIds)}
                className="rounded-lg border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 text-indigo-200 hover:bg-indigo-500/30 cursor-pointer"
              >
                Select {v.label} ({v.memberIds.length})
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                const variantMemberSet = new Set(
                  matchingLegWithVariants.variants.flatMap((v) => v.memberIds),
                );
                selectMemberSubset(
                  members
                    .filter((m) => !variantMemberSet.has(m.id))
                    .map((m) => m.id),
                );
              }}
              className="rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
            >
              Select Main {matchingLegWithVariants.travelMode} Group
            </button>
          </div>
        )}

        {/* Split Type & Participant Selector */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {SPLIT_TYPES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSplitType(st)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                    splitType === st
                      ? "bg-cyan-500 text-slate-950 font-semibold"
                      : "bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-subtle)]"
                  }`}
                >
                  {st === "EQUAL"
                    ? "Equal"
                    : st === "EXACT"
                      ? "Exact"
                      : st === "PERCENTAGE"
                        ? "%"
                        : "Shares (1x/2x)"}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {(splitType === "EXACT" || splitType === "PERCENTAGE") && (
                <button
                  type="button"
                  onClick={fillEqualExactOrPct}
                  className="text-[11px] text-cyan-400 hover:underline cursor-pointer"
                >
                  Auto-fill evenly
                </button>
              )}
              <button
                type="button"
                onClick={applyEligibleDefaults}
                className="text-[11px] text-emerald-400 hover:underline cursor-pointer"
              >
                Reset to eligible
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {splitType === "EXACT" && originalCurrency !== trip.baseCurrency && (
              <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/8 px-3 py-1.5 text-[11px] text-cyan-300">
                Exact split inputs are in trip base currency ({trip.baseCurrency}
                {parsedAmounts
                  ? `, total ${formatCurrency(parsedAmounts.baseMinor, trip.baseCurrency)}`
                  : ""}
                ).
              </div>
            )}
            {members.map((m) => {
              const elig = eligibilityByMember.get(m.id);
              const isEligible = elig?.eligible ?? true;
              const checked = Boolean(selectedMap[m.id]);
              const blocked = !isEligible && !perms.canOverrideEligibility;
              const disableCheckbox = blocked && !checked;
              const previewShare = liveSplitPreview.splits?.get(m.id);

              return (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
                >
                  <label
                    className={`flex items-center gap-2.5 text-xs ${
                      disableCheckbox
                        ? "opacity-60 cursor-not-allowed"
                        : "cursor-pointer"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disableCheckbox}
                      onChange={(e) => {
                        touchedParticipantsRef.current = true;
                        setSelectedMap((prev) => ({
                          ...prev,
                          [m.id]: e.target.checked,
                        }));
                      }}
                      className="h-4 w-4 accent-cyan-500"
                    />
                    <span className="font-medium">{m.displayName}</span>
                    {!isEligible && (
                      <Badge tone="amber">
                        {perms.canOverrideEligibility ? (
                          <Sparkles className="h-3 w-3" />
                        ) : (
                          <Lock className="h-3 w-3" />
                        )}
                        {elig?.reason === "JOINED_LATER"
                          ? perms.canOverrideEligibility
                            ? "Joined later (Admin override)"
                            : checked
                              ? "Joined later — uncheck to save"
                              : "Joined later"
                          : perms.canOverrideEligibility
                            ? "Left early (Admin override)"
                            : checked
                              ? "Left early — uncheck to save"
                              : "Left early"}
                      </Badge>
                    )}
                  </label>

                  <div className="flex items-center gap-2">
                    {checked && splitType === "EXACT" && (
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-[var(--text-muted)]">
                          {CURRENCY_META[trip.baseCurrency].symbol}
                        </span>
                        <Input
                          type="number"
                          step={
                            CURRENCY_META[trip.baseCurrency].decimals === 0
                              ? "1"
                              : "any"
                          }
                          min="0"
                          placeholder="0.00"
                          value={exactInputs[m.id] ?? ""}
                          onChange={(e) =>
                            setExactInputs((prev) => ({
                              ...prev,
                              [m.id]: e.target.value,
                            }))
                          }
                          className="h-8 w-24 font-mono-num text-xs"
                        />
                      </div>
                    )}
                    {checked && splitType === "PERCENTAGE" && (
                      <div className="flex items-center gap-1">
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          placeholder="0.00"
                          value={pctInputs[m.id] ?? ""}
                          onChange={(e) =>
                            setPctInputs((prev) => ({
                              ...prev,
                              [m.id]: e.target.value,
                            }))
                          }
                          className="h-8 w-20 font-mono-num text-xs"
                        />
                        <span className="text-xs text-[var(--text-muted)]">%</span>
                      </div>
                    )}
                    {checked && splitType === "SHARES" && (
                      <div className="flex items-center gap-1">
                        <Input
                          type="number"
                          step="0.5"
                          min="0"
                          placeholder="1"
                          value={shareInputs[m.id] ?? "1"}
                          onChange={(e) =>
                            setShareInputs((prev) => ({
                              ...prev,
                              [m.id]: e.target.value,
                            }))
                          }
                          className="h-8 w-20 font-mono-num text-xs"
                        />
                        <span className="text-xs text-[var(--text-muted)]">x</span>
                      </div>
                    )}

                    <span className="w-20 text-right font-mono-num text-xs font-semibold text-emerald-400">
                      {checked && previewShare != null
                        ? formatCurrency(previewShare, trip.baseCurrency)
                        : "—"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {liveSplitPreview.error ? (
            <div className="flex items-center gap-1.5 text-xs text-rose-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{liveSplitPreview.error}</span>
            </div>
          ) : parsedAmounts && liveSplitPreview.splits ? (
            <div className="flex items-center gap-1.5 text-xs text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>
                Exact total verified:{" "}
                {formatCurrency(parsedAmounts.baseMinor, trip.baseCurrency)} across{" "}
                {selectedMembers.length} member(s)
              </span>
            </div>
          ) : null}
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Notes (optional)
          </label>
          <Input
            placeholder="Receipt note, table split details, or booking ref"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting
              ? "Saving..."
              : editingExpense
                ? "Save Expense Changes"
                : "Add Expense"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
