"use client";

import { useMemo, useState } from "react";
import { Edit3, Plus, Receipt, Search, Trash2 } from "lucide-react";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { getTripDayNumber } from "@/domain/eligibility";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { apiClient } from "@/frontend/lib/api-client";
import { formatShortDateTime } from "@/frontend/lib/format";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { CATEGORY_META, CategoryIcon } from "../TravelModeBadge";
import { Badge, Button, Card, EmptyState, Input, Modal } from "../ui/Primitives";

export function ExpensesTab({
  onOpenNewExpense,
  onEditExpense,
}: {
  onOpenNewExpense: () => void;
  onEditExpense: (expense: ExpenseDTO) => void;
}) {
  const { workspace, permissions } = useTripWorkspace();
  const { trip, members, stops, expenses } = workspace;
  const { busyKey, runMutation } = useTripMutation();

  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | "ALL">(
    "ALL",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmDeleteExpense, setConfirmDeleteExpense] =
    useState<ExpenseDTO | null>(null);

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.id, m.displayName])),
    [members],
  );
  const stopNameMap = useMemo(
    () =>
      new Map(
        stops.map((s) => [
          s.id,
          trip.tripType === "ROUND_TRIP"
            ? `${s.name} · ${s.legPhase === "RETURN" ? "Return" : "Outbound"}`
            : s.name,
        ]),
      ),
    [stops, trip.tripType],
  );

  const filtered = useMemo(() => {
    return expenses.filter((exp) => {
      if (categoryFilter !== "ALL" && exp.category !== categoryFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const payer = (memberNameMap.get(exp.paidByMemberId) ?? "").toLowerCase();
        const stopName = exp.stopId
          ? (stopNameMap.get(exp.stopId) ?? "").toLowerCase()
          : "";
        return (
          exp.title.toLowerCase().includes(q) ||
          payer.includes(q) ||
          stopName.includes(q)
        );
      }
      return true;
    });
  }, [expenses, categoryFilter, searchQuery, memberNameMap, stopNameMap]);

  function handleConfirmDelete() {
    if (!confirmDeleteExpense) return;
    const target = confirmDeleteExpense;
    void runMutation({
      key: target.id,
      action: () => apiClient.deleteExpense(trip.id, target.id),
      successMessage: `Deleted "${target.title}"`,
      errorFallback: "Could not delete expense",
      refreshOnConflict: true,
      onSuccess: () => setConfirmDeleteExpense(null),
    });
  }

  const filteredTotal = filtered.reduce((sum, e) => sum + e.amountMinor, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold">Shared Expenses Ledger</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Showing {filtered.length} of {expenses.length} expenses · Total{" "}
            <span className="font-mono-num font-semibold text-[var(--text-primary)]">
              {formatCurrency(filteredTotal, trip.baseCurrency)}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <Input
              placeholder="Search title, payer, stop..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 h-9 text-xs"
            />
          </div>
          {permissions.canCreateExpense && (
            <Button size="sm" onClick={onOpenNewExpense}>
              <Plus className="h-3.5 w-3.5" />
              Add Expense
            </Button>
          )}
        </div>
      </div>

      {/* Category Filter Strip */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setCategoryFilter("ALL")}
          className={`rounded-full border px-3 py-1 text-xs font-medium cursor-pointer ${
            categoryFilter === "ALL"
              ? "border-cyan-400 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
          }`}
        >
          All Categories
        </button>
        {EXPENSE_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium cursor-pointer ${
              categoryFilter === cat
                ? "border-cyan-400 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
            }`}
          >
            <CategoryIcon category={cat} className="h-3 w-3" />
            {CATEGORY_META[cat].label}
          </button>
        ))}
      </div>

      {/* Expense List */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Receipt className="h-6 w-6" />}
          title={
            expenses.length === 0
              ? "No expenses logged yet"
              : "No matching expenses"
          }
          description={
            expenses.length === 0
              ? "Add your first upfront booking or shared meal to start tracking live balances."
              : "Try clearing your category filter or search query."
          }
          action={
            permissions.canCreateExpense && expenses.length === 0 ? (
              <Button onClick={onOpenNewExpense}>
                <Plus className="h-4 w-4" />
                Add First Expense
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((exp) => {
            const payerName =
              memberNameMap.get(exp.paidByMemberId) ?? "Unknown";
            const stopName = exp.stopId
              ? stopNameMap.get(exp.stopId)
              : undefined;
            const tripDay = getTripDayNumber(
              exp.incurredAt,
              trip.startDate,
              trip.timezone,
            );
            const canEdit = permissions.canEditExpense(exp);
            const canDelete = permissions.canDeleteExpense(exp);
            const hasOverride = exp.splits.some((s) => s.isAdminOverride);

            return (
              <Card key={exp.id} className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                      style={{ color: CATEGORY_META[exp.category].color }}
                    >
                      <CategoryIcon category={exp.category} className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold">{exp.title}</h3>
                        <Badge tone="neutral">
                          {tripDay >= 1 ? `Day ${tripDay}` : "Advance"}
                        </Badge>
                        {exp.isAdvanceFixed && (
                          <Badge tone="indigo">Fixed / Advance</Badge>
                        )}
                        {stopName && <Badge tone="cyan">{stopName}</Badge>}
                        {hasOverride && (
                          <Badge tone="amber">Admin Override</Badge>
                        )}
                      </div>

                      <div className="mt-1 text-xs text-[var(--text-muted)]">
                        Paid by{" "}
                        <strong className="text-[var(--text-primary)]">
                          {payerName}
                        </strong>{" "}
                        ·{" "}
                        {formatShortDateTime(exp.incurredAt, trip.timezone, {
                          includeTime: exp.incurredPrecision === "TIMESTAMP",
                        })}{" "}
                        · Split: {exp.splitType}
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {exp.splits.map((sp) => (
                          <span
                            key={sp.id}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-mono-num ${
                              sp.isAdminOverride
                                ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                            }`}
                          >
                            {memberNameMap.get(sp.memberId) ?? "Member"}:{" "}
                            <strong className="text-[var(--text-primary)]">
                              {formatCurrency(
                                sp.shareAmountMinor,
                                trip.baseCurrency,
                              )}
                            </strong>
                          </span>
                        ))}
                      </div>

                      {exp.notes && (
                        <p className="mt-2 text-xs text-[var(--text-muted)]">
                          {exp.notes}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:flex-col sm:items-end gap-2 shrink-0">
                    <div className="text-right">
                      <div className="text-lg font-bold font-mono-num text-[var(--text-primary)]">
                        {formatCurrency(exp.amountMinor, trip.baseCurrency)}
                      </div>
                      {exp.originalCurrency !== trip.baseCurrency && (
                        <div className="text-[11px] font-mono-num text-cyan-600 dark:text-cyan-400">
                          Orig:{" "}
                          {formatCurrency(
                            exp.originalAmountMinor,
                            exp.originalCurrency,
                          )}
                        </div>
                      )}
                    </div>

                    {(canEdit || canDelete) && (
                      <div className="flex items-center gap-1.5">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => onEditExpense(exp)}
                            title="Edit expense"
                            className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            disabled={busyKey === exp.id}
                            onClick={() => setConfirmDeleteExpense(exp)}
                            title="Delete expense"
                            className="rounded-lg border border-[var(--border-subtle)] p-2 text-rose-500 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(confirmDeleteExpense)}
        onClose={() => setConfirmDeleteExpense(null)}
        title={`Delete "${confirmDeleteExpense?.title ?? "Expense"}"?`}
        subtitle="Member balances and settlement suggestions will recalculate automatically."
        maxWidth="max-w-md"
      >
        {confirmDeleteExpense && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-muted)]">
              This will permanently remove the{" "}
              <strong className="font-mono-num text-[var(--text-primary)]">
                {formatCurrency(
                  confirmDeleteExpense.amountMinor,
                  trip.baseCurrency,
                )}
              </strong>{" "}
              expense and its split records from the trip ledger.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setConfirmDeleteExpense(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={busyKey === confirmDeleteExpense.id}
                onClick={handleConfirmDelete}
              >
                {busyKey === confirmDeleteExpense.id
                  ? "Deleting..."
                  : "Delete Expense"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
