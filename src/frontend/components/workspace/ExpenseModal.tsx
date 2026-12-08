"use client";

import { useMemo, useRef, useState } from "react";
import type {
  ExpenseCategory,
  ExpenseDTO,
  IncurredPrecision,
  SplitType,
  SupportedCurrency,
} from "@/contracts/types";
import {
  getDefaultFxRate,
  minorToMajorString,
} from "@/domain/currency";
import {
  formatLocalDateInZone,
  localDateTimeToUtcIso,
} from "@/domain/eligibility";
import { computeExpenseSplits } from "@/domain/finance";
import { findNearestStop } from "@/domain/route";
import {
  apiClient,
  ApiClientError,
  broadcastTripUpdate,
} from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { Button, Input, Modal } from "../ui/Primitives";
import { ExpenseAmountSection } from "./expenses/ExpenseAmountSection";
import { ExpenseSplitSection } from "./expenses/ExpenseSplitSection";
import {
  buildInitialExpenseFormState,
  buildParticipantInputs,
  computeEligibilityByMember,
  parseExpenseAmountState,
  reconcileParticipantSelection,
} from "./expenses/expenseFormUtils";

function ExpenseModalForm({
  editingExpense,
  onClose,
}: {
  editingExpense: ExpenseDTO | null;
  onClose: () => void;
}) {
  const { workspace, permissions, applyWorkspaceUpdate, refreshLatest, notify } =
    useTripWorkspace();
  const { trip, members, stops, legs, currentMember } = workspace;

  const [initial] = useState(() =>
    buildInitialExpenseFormState({
      editingExpense,
      members,
      baseCurrency: trip.baseCurrency,
      timezone: trip.timezone,
      currentMemberId: currentMember?.id,
    }),
  );

  const [title, setTitle] = useState(initial.title);
  const [category, setCategory] = useState<ExpenseCategory>(initial.category);
  const [amountInput, setAmountInput] = useState(initial.amountInput);
  const [originalCurrency, setOriginalCurrency] = useState<SupportedCurrency>(
    initial.originalCurrency,
  );
  const [fxRateInput, setFxRateInput] = useState(initial.fxRateInput);
  const [dateStr, setDateStr] = useState(initial.dateStr);
  const [timeStr, setTimeStr] = useState(initial.timeStr);
  const [precision, setPrecision] = useState<IncurredPrecision>(initial.precision);
  const [isAdvanceFixed, setIsAdvanceFixed] = useState(initial.isAdvanceFixed);
  const [paidByMemberId, setPaidByMemberId] = useState(initial.paidByMemberId);
  const [stopId, setStopId] = useState(initial.stopId);
  const [splitType, setSplitType] = useState<SplitType>(initial.splitType);
  const [notes, setNotes] = useState(initial.notes);

  const [selectedMap, setSelectedMap] = useState<Record<string, boolean>>(
    initial.selectedMap,
  );
  const touchedParticipantsRef = useRef(initial.touchedParticipants);
  const [exactInputs, setExactInputs] = useState<Record<string, string>>(
    initial.exactInputs,
  );
  const [pctInputs, setPctInputs] = useState<Record<string, string>>(
    initial.pctInputs,
  );
  const [shareInputs, setShareInputs] = useState<Record<string, string>>(
    initial.shareInputs,
  );
  const [submitting, setSubmitting] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const stopOrderById = useMemo(
    () => new Map(stops.map((s) => [s.id, s.orderIndex])),
    [stops],
  );

  const { iso: incurredAtIso, valid: hasValidDateTime } = useMemo(() => {
    try {
      const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
        ? dateStr
        : null;
      const targetTime =
        precision === "DATE"
          ? "12:00"
          : /^\d{2}:\d{2}$/.test(timeStr)
            ? timeStr
            : null;
      if (!targetDate || !targetTime) {
        return { iso: new Date().toISOString(), valid: false };
      }
      return {
        iso: localDateTimeToUtcIso(targetDate, targetTime, trip.timezone),
        valid: true,
      };
    } catch {
      return { iso: new Date().toISOString(), valid: false };
    }
  }, [dateStr, timeStr, precision, trip.timezone]);

  const eligibilityByMember = useMemo(
    () =>
      computeEligibilityByMember({
        members,
        incurredAtIso,
        precision,
        timeZone: trip.timezone,
        stopId,
        stopOrderById,
      }),
    [members, incurredAtIso, precision, trip.timezone, stopId, stopOrderById],
  );

  function syncSelectionForContext(next: {
    date?: string;
    time?: string;
    precision?: IncurredPrecision;
    stopId?: string;
  }) {
    if (editingExpense) return;
    const nextDate = next.date ?? dateStr;
    const nextTime = next.time ?? timeStr;
    const nextPrecision = next.precision ?? precision;
    const nextStopId = next.stopId ?? stopId;
    let nextIso: string;
    try {
      nextIso = localDateTimeToUtcIso(
        /^\d{4}-\d{2}-\d{2}$/.test(nextDate)
          ? nextDate
          : formatLocalDateInZone(new Date(), trip.timezone),
        nextPrecision === "DATE"
          ? "12:00"
          : /^\d{2}:\d{2}$/.test(nextTime)
            ? nextTime
            : "12:00",
        trip.timezone,
      );
    } catch {
      return;
    }
    const nextElig = computeEligibilityByMember({
      members,
      incurredAtIso: nextIso,
      precision: nextPrecision,
      timeZone: trip.timezone,
      stopId: nextStopId,
      stopOrderById,
    });
    setSelectedMap((prev) =>
      reconcileParticipantSelection({
        prevSelected: prev,
        touchedParticipants: touchedParticipantsRef.current,
        canOverrideEligibility: permissions.canOverrideEligibility,
        members,
        eligibilityByMember: nextElig,
      }),
    );
  }

  function applyEligibleDefaults() {
    touchedParticipantsRef.current = false;
    const nextSel: Record<string, boolean> = {};
    for (const m of members) {
      nextSel[m.id] = eligibilityByMember.get(m.id)?.eligible ?? true;
    }
    setSelectedMap(nextSel);
  }

  function handleDetectNearestStop() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      notify("Browser geolocation is unavailable on this device.", "error");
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
          notify("No trip stop within 100 km of your current location.");
          return;
        }
        setStopId(match.stop.id);
        syncSelectionForContext({ stopId: match.stop.id });
        notify(
          `Tagged nearest stop: ${match.stop.name} (${match.distanceKm.toFixed(1)} km)`,
        );
      },
      () => {
        setDetectingGps(false);
        notify("Location permission denied or unavailable.", "error");
      },
      { enableHighAccuracy: false, timeout: 6000 },
    );
  }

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
      nextSel[m.id] =
        allowed.has(m.id) && (elig || permissions.canOverrideEligibility);
    }
    setSelectedMap(nextSel);
  }

  const parsedAmountState = useMemo(
    () =>
      parseExpenseAmountState({
        amountInput,
        originalCurrency,
        baseCurrency: trip.baseCurrency,
        fxRateInput,
      }),
    [amountInput, originalCurrency, fxRateInput, trip.baseCurrency],
  );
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
      const participants = buildParticipantInputs({
        splitType,
        selectedMembers,
        exactInputs,
        pctInputs,
        shareInputs,
        baseCurrency: trip.baseCurrency,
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
        next[s.memberId] = minorToMajorString(
          s.shareAmountMinor,
          trip.baseCurrency,
        );
      }
      setExactInputs((prev) => ({ ...prev, ...next }));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!hasValidDateTime) {
      setFormError("Please enter a valid expense date and time.");
      return;
    }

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
    if (!permissions.canOverrideEligibility) {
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

    const participants = buildParticipantInputs({
      splitType,
      selectedMembers,
      exactInputs,
      pctInputs,
      shareInputs,
      baseCurrency: trip.baseCurrency,
      eligibilityByMember,
      includeOverrideFlag: true,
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
      applyWorkspaceUpdate(next);
      notify(editingExpense ? "Expense updated" : `Added "${title}"`);
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 409) {
        await refreshLatest();
        notify(err.message, "info");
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
    <form onSubmit={handleSubmit} className="space-y-4">
      {formError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400">
          {formError}
        </div>
      )}

      <ExpenseAmountSection
        title={title}
        amountInput={amountInput}
        originalCurrency={originalCurrency}
        baseCurrency={trip.baseCurrency}
        fxRateInput={fxRateInput}
        parsedAmounts={parsedAmounts}
        category={category}
        paidByMemberId={paidByMemberId}
        stopId={stopId}
        dateStr={dateStr}
        timeStr={timeStr}
        precision={precision}
        isAdvanceFixed={isAdvanceFixed}
        timezone={trip.timezone}
        tripType={trip.tripType}
        members={members}
        stops={stops}
        detectingGps={detectingGps}
        onTitleChange={setTitle}
        onAmountChange={setAmountInput}
        onCurrencyChange={(nextCurrency) => {
          setOriginalCurrency(nextCurrency);
          setFxRateInput(
            String(getDefaultFxRate(nextCurrency, trip.baseCurrency)),
          );
        }}
        onFxRateChange={setFxRateInput}
        onCategoryChange={setCategory}
        onPaidByChange={setPaidByMemberId}
        onStopChange={(nextStopId) => {
          setStopId(nextStopId);
          syncSelectionForContext({ stopId: nextStopId });
        }}
        onDetectNearestStop={handleDetectNearestStop}
        onDateChange={(nextDate) => {
          setDateStr(nextDate);
          syncSelectionForContext({ date: nextDate });
        }}
        onTimeChange={(nextTime) => {
          setTimeStr(nextTime);
          syncSelectionForContext({ time: nextTime });
        }}
        onTogglePrecision={() => {
          const nextPrecision = precision === "TIMESTAMP" ? "DATE" : "TIMESTAMP";
          setPrecision(nextPrecision);
          syncSelectionForContext({ precision: nextPrecision });
        }}
        onAdvanceFixedChange={setIsAdvanceFixed}
      />

      <ExpenseSplitSection
        members={members}
        selectedMembersCount={selectedMembers.length}
        selectedMap={selectedMap}
        eligibilityByMember={eligibilityByMember}
        canOverrideEligibility={permissions.canOverrideEligibility}
        splitType={splitType}
        originalCurrency={originalCurrency}
        baseCurrency={trip.baseCurrency}
        parsedAmounts={parsedAmounts}
        exactInputs={exactInputs}
        pctInputs={pctInputs}
        shareInputs={shareInputs}
        liveSplitPreview={liveSplitPreview}
        matchingLegWithVariants={matchingLegWithVariants}
        onSelectMemberSubset={selectMemberSubset}
        onSplitTypeChange={setSplitType}
        onAutoFillEvenly={fillEqualExactOrPct}
        onResetToEligible={applyEligibleDefaults}
        onToggleMember={(memberId, checked) => {
          touchedParticipantsRef.current = true;
          setSelectedMap((prev) => ({ ...prev, [memberId]: checked }));
        }}
        onExactChange={(memberId, val) =>
          setExactInputs((prev) => ({ ...prev, [memberId]: val }))
        }
        onPctChange={(memberId, val) =>
          setPctInputs((prev) => ({ ...prev, [memberId]: val }))
        }
        onShareChange={(memberId, val) =>
          setShareInputs((prev) => ({ ...prev, [memberId]: val }))
        }
      />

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
  );
}

export function ExpenseModal({
  open,
  onClose,
  editingExpense,
}: {
  open: boolean;
  onClose: () => void;
  editingExpense: ExpenseDTO | null;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingExpense ? "Edit Expense" : "Quick Add Expense"}
      subtitle="Eligibility evaluates join/exit dates and stop bounds automatically."
      maxWidth="max-w-2xl"
    >
      {open && (
        <ExpenseModalForm
          key={
            editingExpense
              ? `${editingExpense.id}-${editingExpense.version}`
              : "new"
          }
          editingExpense={editingExpense}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}
