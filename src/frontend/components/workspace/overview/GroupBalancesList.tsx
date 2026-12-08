"use client";

import {
  Crown,
  Edit3,
  LogOut,
  RotateCcw,
  Shield,
  UserCheck,
  UserMinus,
} from "lucide-react";
import type { TripMemberDTO } from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { Badge, Button, Card } from "../../ui/Primitives";

export function GroupBalancesList({
  stopNameById,
  onEditMember,
  onLeaveMember,
}: {
  stopNameById: Map<string, string>;
  onEditMember: (member: TripMemberDTO) => void;
  onLeaveMember: (member: TripMemberDTO) => void;
}) {
  const { workspace, permissions } = useTripWorkspace();
  const { trip, currentMember, members, balances } = workspace;
  const { busyKey, runMutation } = useTripMutation();

  function handleReactivate(target: TripMemberDTO) {
    void runMutation({
      key: target.id,
      action: () =>
        apiClient.updateMember(trip.id, target.id, { status: "ACTIVE" }),
      successMessage: `${target.displayName} marked active again`,
      errorFallback: "Could not reactivate member",
    });
  }

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">Live Group Balances</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Net balance = Paid − Consumed + Settlements Sent − Settlements
            Received
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {balances.map((b) => {
          const memberObj = members.find((m) => m.id === b.memberId)!;
          const isMe = currentMember?.id === b.memberId;
          const canEdit = permissions.isEffectiveAdmin || isMe;

          return (
            <div
              key={b.memberId}
              className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-slate-950"
                  style={{ backgroundColor: b.avatarColor }}
                >
                  {b.displayName.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-sm">
                      {b.displayName}
                    </span>
                    {isMe && <Badge tone="cyan">You</Badge>}
                    {b.isCreator ? (
                      <Badge tone="amber">
                        <Crown className="h-3 w-3" />
                        Creator
                      </Badge>
                    ) : (
                      b.role === "ADMIN" && (
                        <Badge tone="indigo">
                          <Shield className="h-3 w-3" />
                          Admin
                        </Badge>
                      )
                    )}
                    {b.status === "LEFT" ? (
                      <Badge tone="amber">
                        <UserMinus className="h-3 w-3" />
                        Left
                      </Badge>
                    ) : (
                      <Badge tone="emerald">
                        <UserCheck className="h-3 w-3" />
                        Active
                      </Badge>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                    <span>
                      Paid:{" "}
                      <strong className="font-mono-num text-[var(--text-primary)]">
                        {formatCurrency(b.expensePaidMinor, trip.baseCurrency)}
                      </strong>
                    </span>
                    <span>
                      Share:{" "}
                      <strong className="font-mono-num text-[var(--text-primary)]">
                        {formatCurrency(
                          b.expenseConsumedMinor,
                          trip.baseCurrency,
                        )}
                      </strong>
                    </span>
                    {memberObj.entryStopId && (
                      <span className="text-cyan-600 dark:text-cyan-400">
                        Joins at{" "}
                        {stopNameById.get(memberObj.entryStopId) ?? "Stop"}
                      </span>
                    )}
                    {memberObj.exitStopId && (
                      <span className="text-amber-600 dark:text-amber-400">
                        Exits at{" "}
                        {stopNameById.get(memberObj.exitStopId) ?? "Stop"}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 sm:justify-end">
                <div className="text-right">
                  <div
                    className={`text-base font-bold font-mono-num ${
                      b.netBalanceMinor > 0
                        ? "text-emerald-500 dark:text-emerald-400"
                        : b.netBalanceMinor < 0
                          ? "text-rose-500 dark:text-rose-400"
                          : "text-[var(--text-muted)]"
                    }`}
                  >
                    {b.netBalanceMinor > 0 ? "+" : ""}
                    {formatCurrency(b.netBalanceMinor, trip.baseCurrency)}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    {b.netBalanceMinor > 0
                      ? "is owed"
                      : b.netBalanceMinor < 0
                        ? "owes"
                        : "settled"}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {isMe && permissions.canLeaveSelf && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => onLeaveMember(memberObj)}
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Leave Trip
                    </Button>
                  )}

                  {!isMe &&
                    permissions.canManageMembers &&
                    !memberObj.isCreator &&
                    trip.status === "ACTIVE" &&
                    (memberObj.status === "ACTIVE" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => onLeaveMember(memberObj)}
                      >
                        <UserMinus className="h-3.5 w-3.5 text-amber-400" />
                        Mark Left
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busyKey === memberObj.id}
                        onClick={() => handleReactivate(memberObj)}
                      >
                        <RotateCcw className="h-3.5 w-3.5 text-emerald-400" />
                        {busyKey === memberObj.id ? "Updating..." : "Reactivate"}
                      </Button>
                    ))}

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => onEditMember(memberObj)}
                      title="Manage member"
                      className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
