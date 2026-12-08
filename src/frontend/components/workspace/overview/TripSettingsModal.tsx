"use client";

import { useState } from "react";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type PermissionPreset,
  type TripPermissionsPolicy,
} from "@/contracts/types";
import { majorToMinor, minorToMajorString } from "@/domain/currency";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { PermissionMatrixEditor } from "../../PermissionMatrixEditor";
import { CATEGORY_META } from "../../TravelModeBadge";
import { Button, Input, Modal } from "../../ui/Primitives";

function TripSettingsForm({ onClose }: { onClose: () => void }) {
  const { workspace, permissions, notify } = useTripWorkspace();
  const { trip, categoryBudgets } = workspace;
  const { busy, runMutation } = useTripMutation();

  const [tripName, setTripName] = useState(trip.name);
  const [tripStart, setTripStart] = useState(trip.startDate);
  const [tripEnd, setTripEnd] = useState(trip.endDate);
  const [tripBudget, setTripBudget] = useState(() =>
    trip.budgetMinor
      ? minorToMajorString(trip.budgetMinor, trip.baseCurrency)
      : "",
  );
  const [permissionPreset, setPermissionPreset] = useState<PermissionPreset>(
    trip.permissionPreset,
  );
  const [permissionsPolicy, setPermissionsPolicy] =
    useState<TripPermissionsPolicy>(trip.permissionsPolicy);
  const [catBudgets, setCatBudgets] = useState<Record<ExpenseCategory, string>>(
    () => {
      const initial = {} as Record<ExpenseCategory, string>;
      for (const c of EXPENSE_CATEGORIES) {
        const found = categoryBudgets.find((b) => b.category === c);
        initial[c] = found
          ? minorToMajorString(found.limitMinor, trip.baseCurrency)
          : "";
      }
      return initial;
    },
  );

  function handleSave(e: React.FormEvent) {
    e.preventDefault();

    let budgetMinor: number | null = null;
    if (tripBudget.trim()) {
      try {
        const parsedBudget = majorToMinor(tripBudget.trim(), trip.baseCurrency);
        if (parsedBudget <= 0) {
          notify(
            "Overall budget must be greater than zero, or leave blank for no cap.",
            "error",
          );
          return;
        }
        budgetMinor = parsedBudget;
      } catch {
        notify("Please enter a valid numeric overall trip budget.", "error");
        return;
      }
    }

    const nextCategoryBudgets: Array<{
      category: ExpenseCategory;
      limitMinor: number;
    }> = [];
    for (const category of EXPENSE_CATEGORIES) {
      const val = catBudgets[category]?.trim();
      if (!val) continue;
      try {
        const limitMinor = majorToMinor(val, trip.baseCurrency);
        if (limitMinor < 0) {
          notify(
            `${CATEGORY_META[category].label} budget cannot be negative.`,
            "error",
          );
          return;
        }
        if (limitMinor > 0) {
          nextCategoryBudgets.push({ category, limitMinor });
        }
      } catch {
        notify(
          `Please enter a valid number for ${CATEGORY_META[category].label} budget.`,
          "error",
        );
        return;
      }
    }

    void runMutation({
      action: () =>
        apiClient.updateTrip(trip.id, {
          name: tripName,
          startDate: tripStart,
          endDate: tripEnd,
          budgetMinor,
          categoryBudgets: nextCategoryBudgets,
          ...(permissions.canEditPermissionsPolicy
            ? { permissionPreset, permissionsPolicy }
            : {}),
        }),
      successMessage: "Trip settings saved",
      errorFallback: "Failed to save settings",
      onSuccess: onClose,
    });
  }

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
          Trip Name
        </label>
        <Input
          required
          value={tripName}
          onChange={(e) => setTripName(e.target.value)}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Start Date
          </label>
          <Input
            type="date"
            required
            value={tripStart}
            onChange={(e) => setTripStart(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            End Date
          </label>
          <Input
            type="date"
            required
            value={tripEnd}
            onChange={(e) => setTripEnd(e.target.value)}
          />
        </div>
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
          Overall Trip Budget ({trip.baseCurrency})
        </label>
        <Input
          type="number"
          min="0"
          step="any"
          placeholder="Optional total budget"
          value={tripBudget}
          onChange={(e) => setTripBudget(e.target.value)}
        />
      </div>

      <div className="border-t border-[var(--border-subtle)] pt-3">
        <div className="mb-2 text-xs font-semibold">
          Optional Category Budgets ({trip.baseCurrency})
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {EXPENSE_CATEGORIES.map((cat) => (
            <div key={cat}>
              <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                {CATEGORY_META[cat].label}
              </label>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="No cap"
                value={catBudgets[cat] ?? ""}
                onChange={(e) =>
                  setCatBudgets((prev) => ({ ...prev, [cat]: e.target.value }))
                }
              />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        {!permissions.canEditPermissionsPolicy && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            Only the Trip Creator can modify group permission presets or custom
            rules.
          </p>
        )}
        <PermissionMatrixEditor
          preset={permissionPreset}
          policy={permissionsPolicy}
          disabled={!permissions.canEditPermissionsPolicy}
          onChangePreset={setPermissionPreset}
          onChangePolicy={setPermissionsPolicy}
        />
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving..." : "Save Settings"}
        </Button>
      </div>
    </form>
  );
}

export function TripSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { workspace } = useTripWorkspace();
  const { trip } = workspace;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Trip Settings, Budgets & Permissions"
      subtitle={`Base Currency: ${trip.baseCurrency} (${trip.hasExpenses ? "locked" : "editable"}) · Timezone: ${trip.timezone}`}
      maxWidth="max-w-2xl"
    >
      {open && <TripSettingsForm key={trip.id} onClose={onClose} />}
    </Modal>
  );
}
