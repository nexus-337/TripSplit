"use client";

import { Shield } from "lucide-react";
import {
  BASIC_PERMISSION_SCOPES,
  EXPENSE_MUTATION_SCOPES,
  PERMISSION_PRESETS,
  SETTLEMENT_PERMISSION_SCOPES,
  type PermissionPreset,
  type TripPermissionsPolicy,
} from "@/contracts/types";
import { PRESET_POLICIES } from "@/domain/permissions";
import { Select } from "./ui/Primitives";

const PRESET_META: Record<
  PermissionPreset,
  { title: string; summary: string }
> = {
  BALANCED: {
    title: "Balanced (Recommended)",
    summary:
      "Members manage own expenses & add/edit/reorder stops; only Admin deletes stops; involved parties or Admin mark settlements.",
  },
  STRICT_ADMIN: {
    title: "Strict Admin Route",
    summary:
      "Members only log & edit own expenses; only Trip Admins can change stops or travel modes.",
  },
  OPEN_COLLAB: {
    title: "Open Collaboration",
    summary:
      "Active members can freely collaborate on all route edits & deletions while protecting others' expenses.",
  },
  CUSTOM: {
    title: "Custom Matrix",
    summary: "Choose exactly who can perform each type of action below.",
  },
};

export function PermissionMatrixEditor({
  preset,
  policy,
  disabled = false,
  onChangePreset,
  onChangePolicy,
}: {
  preset: PermissionPreset;
  policy: TripPermissionsPolicy;
  disabled?: boolean;
  onChangePreset: (next: PermissionPreset) => void;
  onChangePolicy: (next: TripPermissionsPolicy) => void;
}) {
  function handlePresetClick(nextPreset: PermissionPreset) {
    if (disabled) return;
    onChangePreset(nextPreset);
    if (nextPreset !== "CUSTOM") {
      onChangePolicy(PRESET_POLICIES[nextPreset]);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3.5">
      <div className="flex items-center gap-1.5 text-xs font-semibold">
        <Shield className="h-3.5 w-3.5 text-indigo-400" />
        Group Control &amp; Permissions
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {PERMISSION_PRESETS.map((p) => {
          const active = preset === p;
          return (
            <button
              key={p}
              type="button"
              disabled={disabled}
              onClick={() => handlePresetClick(p)}
              className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer disabled:opacity-60 ${
                active
                  ? "border-cyan-400 bg-cyan-500/12"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
              }`}
            >
              <div className="text-xs font-semibold">{PRESET_META[p].title}</div>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)] leading-snug">
                {PRESET_META[p].summary}
              </p>
            </button>
          );
        })}
      </div>

      {preset === "CUSTOM" && (
        <div className="grid gap-2.5 sm:grid-cols-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              Add / Edit Stops &amp; Modes
            </label>
            <Select
              disabled={disabled}
              value={policy.routeAddEdit}
              onChange={(e) =>
                onChangePolicy({
                  ...policy,
                  routeAddEdit: e.target.value as TripPermissionsPolicy["routeAddEdit"],
                })
              }
            >
              {BASIC_PERMISSION_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s === "ADMIN_ONLY" ? "Admins Only" : "All Active Members"}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              Reorder Route Stops
            </label>
            <Select
              disabled={disabled}
              value={policy.routeReorder}
              onChange={(e) =>
                onChangePolicy({
                  ...policy,
                  routeReorder: e.target.value as TripPermissionsPolicy["routeReorder"],
                })
              }
            >
              {BASIC_PERMISSION_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s === "ADMIN_ONLY" ? "Admins Only" : "All Active Members"}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              Delete Route Stops
            </label>
            <Select
              disabled={disabled}
              value={policy.routeDelete}
              onChange={(e) =>
                onChangePolicy({
                  ...policy,
                  routeDelete: e.target.value as TripPermissionsPolicy["routeDelete"],
                })
              }
            >
              {BASIC_PERMISSION_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s === "ADMIN_ONLY" ? "Admins Only" : "All Active Members"}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              Log New Expenses
            </label>
            <Select
              disabled={disabled}
              value={policy.expenseCreate}
              onChange={(e) =>
                onChangePolicy({
                  ...policy,
                  expenseCreate: e.target.value as TripPermissionsPolicy["expenseCreate"],
                })
              }
            >
              {BASIC_PERMISSION_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s === "ADMIN_ONLY" ? "Admins Only" : "All Active Members"}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              Edit Expenses
            </label>
            <Select
              disabled={disabled}
              value={policy.expenseEdit}
              onChange={(e) =>
                onChangePolicy({
                  ...policy,
                  expenseEdit: e.target.value as TripPermissionsPolicy["expenseEdit"],
                })
              }
            >
              {EXPENSE_MUTATION_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s === "ADMIN_ONLY"
                    ? "Admins Only"
                    : s === "OWNER_AND_ADMIN"
                      ? "Creator / Payer & Admins"
                      : "All Active Members"}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              Delete Expenses
            </label>
            <Select
              disabled={disabled}
              value={policy.expenseDelete}
              onChange={(e) =>
                onChangePolicy({
                  ...policy,
                  expenseDelete: e.target.value as TripPermissionsPolicy["expenseDelete"],
                })
              }
            >
              {EXPENSE_MUTATION_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s === "ADMIN_ONLY"
                    ? "Admins Only"
                    : s === "OWNER_AND_ADMIN"
                      ? "Creator / Payer & Admins"
                      : "All Active Members"}
                </option>
              ))}
            </Select>
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              Mark Settlement Transfers Paid / Undo
            </label>
            <Select
              disabled={disabled}
              value={policy.settlementRecord}
              onChange={(e) =>
                onChangePolicy({
                  ...policy,
                  settlementRecord: e.target
                    .value as TripPermissionsPolicy["settlementRecord"],
                })
              }
            >
              {SETTLEMENT_PERMISSION_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s === "ADMIN_ONLY"
                    ? "Admins Only"
                    : s === "INVOLVED_AND_ADMIN"
                      ? "Involved Payer/Recipient & Admins"
                      : "All Active Members"}
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}
    </div>
  );
}
