"use client";

import { useState } from "react";
import {
  Activity,
  Check,
  Copy,
  Crown,
  Edit3,
  Lock,
  LogOut,
  RotateCcw,
  Settings,
  Shield,
  Unlock,
  UserCheck,
  UserMinus,
  Users,
} from "lucide-react";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type PermissionPreset,
  type TripMemberDTO,
  type TripPermissionsPolicy,
  type TripWorkspaceDTO,
} from "@/contracts/types";
import {
  formatCurrency,
  majorToMinor,
  minorToMajorString,
} from "@/domain/currency";
import {
  formatDateTimeInputInZone,
  zonedDateTimeInputToUtcIso,
} from "@/domain/eligibility";
import { evaluateTripPermissions } from "@/domain/permissions";
import { apiClient, broadcastTripUpdate } from "@/frontend/lib/api-client";
import { PermissionMatrixEditor } from "../PermissionMatrixEditor";
import { CATEGORY_META } from "../TravelModeBadge";
import { Badge, Button, Card, Input, Modal, Select } from "../ui/Primitives";

export function OverviewTab({
  workspace,
  onWorkspaceUpdated,
  onNotify,
  onOpenSettlement,
}: {
  workspace: TripWorkspaceDTO;
  onWorkspaceUpdated: (next: TripWorkspaceDTO) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
  onOpenSettlement: () => void;
}) {
  const { trip, currentMember, members, stops, balances, expenses, activityLogs } =
    workspace;

  const perms = evaluateTripPermissions({
    tripStatus: trip.status,
    preset: trip.permissionPreset,
    policy: trip.permissionsPolicy,
    member: currentMember,
  });

  const stopNameById = new Map(
    stops.map((s) => [
      s.id,
      trip.tripType === "ROUND_TRIP"
        ? `${s.name} (${s.legPhase === "RETURN" ? "Return" : "Outbound"})`
        : s.name,
    ]),
  );

  const [copiedInvite, setCopiedInvite] = useState(false);
  const [editingMember, setEditingMember] = useState<TripMemberDTO | null>(null);
  const [memberName, setMemberName] = useState("");
  const [memberUpi, setMemberUpi] = useState("");
  const [memberRole, setMemberRole] = useState<"ADMIN" | "MEMBER">("MEMBER");
  const [memberStatus, setMemberStatus] = useState<"ACTIVE" | "LEFT">("ACTIVE");
  const [memberJoinedAt, setMemberJoinedAt] = useState("");
  const [memberLeftAt, setMemberLeftAt] = useState("");
  const [memberEntryStopId, setMemberEntryStopId] = useState("");
  const [memberExitStopId, setMemberExitStopId] = useState("");
  const [savingMember, setSavingMember] = useState(false);
  const [leavingTarget, setLeavingTarget] = useState<TripMemberDTO | null>(null);
  const [leaveDateTime, setLeaveDateTime] = useState("");
  const [leaveExitStopId, setLeaveExitStopId] = useState("");
  const [savingLeave, setSavingLeave] = useState(false);
  const [reactivatingId, setReactivatingId] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tripName, setTripName] = useState(trip.name);
  const [tripStart, setTripStart] = useState(trip.startDate);
  const [tripEnd, setTripEnd] = useState(trip.endDate);
  const [tripBudget, setTripBudget] = useState(
    trip.budgetMinor ? minorToMajorString(trip.budgetMinor, trip.baseCurrency) : "",
  );
  const [permissionPreset, setPermissionPreset] = useState<PermissionPreset>(
    trip.permissionPreset,
  );
  const [permissionsPolicy, setPermissionsPolicy] =
    useState<TripPermissionsPolicy>(trip.permissionsPolicy);
  const [catBudgets, setCatBudgets] = useState<Record<ExpenseCategory, string>>(() => {
    const initial = {} as Record<ExpenseCategory, string>;
    for (const c of EXPENSE_CATEGORIES) {
      const found = workspace.categoryBudgets.find((b) => b.category === c);
      initial[c] = found
        ? minorToMajorString(found.limitMinor, trip.baseCurrency)
        : "";
    }
    return initial;
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [lifecycleLoading, setLifecycleLoading] = useState(false);

  const totalCostMinor = expenses.reduce((s, e) => s + e.amountMinor, 0);
  const myBalance =
    balances.find((b) => b.memberId === currentMember?.id)?.netBalanceMinor ?? 0;
  const activeCount = members.filter((m) => m.status === "ACTIVE").length;
  const leftCount = members.length - activeCount;

  const inviteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/join/${trip.inviteCode}`
      : `/join/${trip.inviteCode}`;

  async function copyInviteLink() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      onNotify(`Invite code: ${trip.inviteCode}`);
    }
  }

  function openLeaveModal(target: TripMemberDTO) {
    setLeavingTarget(target);
    setLeaveDateTime(formatDateTimeInputInZone(new Date(), trip.timezone));
    setLeaveExitStopId(target.exitStopId ?? "");
  }

  async function handleConfirmLeave(e: React.FormEvent) {
    e.preventDefault();
    if (!leavingTarget) return;
    setSavingLeave(true);
    try {
      const next = await apiClient.updateMember(trip.id, leavingTarget.id, {
        status: "LEFT",
        leftAt: leaveDateTime
          ? zonedDateTimeInputToUtcIso(leaveDateTime, trip.timezone)
          : new Date().toISOString(),
        exitStopId: leaveExitStopId || null,
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      const wasSelf = leavingTarget.id === currentMember?.id;
      const targetName = leavingTarget.displayName;
      setLeavingTarget(null);
      onNotify(
        wasSelf
          ? "You have left the trip early. Future expenses won't include you."
          : `${targetName} marked as left.`,
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Could not update leave status",
        "error",
      );
    } finally {
      setSavingLeave(false);
    }
  }

  async function handleReactivateMember(target: TripMemberDTO) {
    setReactivatingId(target.id);
    try {
      const next = await apiClient.updateMember(trip.id, target.id, {
        status: "ACTIVE",
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify(`${target.displayName} marked active again`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Could not reactivate member",
        "error",
      );
    } finally {
      setReactivatingId(null);
    }
  }

  function openMemberEditor(m: TripMemberDTO) {
    setEditingMember(m);
    setMemberName(m.displayName);
    setMemberUpi(m.upiId ?? "");
    setMemberRole(m.role);
    setMemberStatus(m.status);
    setMemberJoinedAt(formatDateTimeInputInZone(m.joinedAt, trip.timezone));
    setMemberLeftAt(formatDateTimeInputInZone(m.leftAt, trip.timezone));
    setMemberEntryStopId(m.entryStopId ?? "");
    setMemberExitStopId(m.exitStopId ?? "");
  }

  function syncTimestampFromStop(stopId: string, which: "entry" | "exit") {
    const stop = stops.find((s) => s.id === stopId);
    if (!stop) return;
    if (which === "entry" && stop.arrivalAt) {
      setMemberJoinedAt(formatDateTimeInputInZone(stop.arrivalAt, trip.timezone));
      onNotify(`Synced join time to ${stop.name} arrival`);
    } else if (which === "exit" && (stop.departureAt || stop.arrivalAt)) {
      setMemberLeftAt(
        formatDateTimeInputInZone(
          stop.departureAt ?? stop.arrivalAt,
          trip.timezone,
        ),
      );
      onNotify(`Synced exit time to ${stop.name} schedule`);
    }
  }

  function openSettingsModal() {
    setTripName(trip.name);
    setTripStart(trip.startDate);
    setTripEnd(trip.endDate);
    setTripBudget(
      trip.budgetMinor
        ? minorToMajorString(trip.budgetMinor, trip.baseCurrency)
        : "",
    );
    const freshCatBudgets = {} as Record<ExpenseCategory, string>;
    for (const c of EXPENSE_CATEGORIES) {
      const found = workspace.categoryBudgets.find((b) => b.category === c);
      freshCatBudgets[c] = found
        ? minorToMajorString(found.limitMinor, trip.baseCurrency)
        : "";
    }
    setCatBudgets(freshCatBudgets);
    setPermissionPreset(trip.permissionPreset);
    setPermissionsPolicy(trip.permissionsPolicy);
    setSettingsOpen(true);
  }

  async function handleSaveMember(e: React.FormEvent) {
    e.preventDefault();
    if (!editingMember) return;
    setSavingMember(true);
    try {
      const payload: Parameters<typeof apiClient.updateMember>[2] = {
        displayName: memberName,
        upiId: memberUpi.trim() || null,
      };
      if (perms.canManageMembers && trip.status === "ACTIVE") {
        if (!editingMember.isCreator) {
          payload.role = memberRole;
          payload.status = memberStatus;
        }
        if (memberJoinedAt) {
          payload.joinedAt = zonedDateTimeInputToUtcIso(
            memberJoinedAt,
            trip.timezone,
          );
        }
        payload.leftAt =
          (editingMember.isCreator ? "ACTIVE" : memberStatus) === "LEFT"
            ? memberLeftAt
              ? zonedDateTimeInputToUtcIso(memberLeftAt, trip.timezone)
              : new Date().toISOString()
            : null;
        payload.entryStopId = memberEntryStopId || null;
        payload.exitStopId = memberExitStopId || null;
      }

      const next = await apiClient.updateMember(trip.id, editingMember.id, payload);
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      setEditingMember(null);
      onNotify("Member updated");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Could not update member",
        "error",
      );
    } finally {
      setSavingMember(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const budgetMinor = tripBudget.trim()
        ? majorToMinor(tripBudget.trim(), trip.baseCurrency)
        : null;
      const categoryBudgets = EXPENSE_CATEGORIES.flatMap((category) => {
        const val = catBudgets[category]?.trim();
        if (!val) return [];
        const limitMinor = majorToMinor(val, trip.baseCurrency);
        return limitMinor > 0 ? [{ category, limitMinor }] : [];
      });

      const next = await apiClient.updateTrip(trip.id, {
        name: tripName,
        startDate: tripStart,
        endDate: tripEnd,
        budgetMinor,
        categoryBudgets,
        ...(perms.canEditPermissionsPolicy
          ? { permissionPreset, permissionsPolicy }
          : {}),
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      setSettingsOpen(false);
      onNotify("Trip settings saved");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save settings",
        "error",
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleToggleTripStatus() {
    setLifecycleLoading(true);
    try {
      const next =
        trip.status === "ACTIVE"
          ? await apiClient.closeTrip(trip.id)
          : await apiClient.reopenTrip(trip.id);
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify(
        next.trip.status === "CLOSED"
          ? "Trip closed — final settlement generated!"
          : "Trip reopened for editing.",
      );
      if (next.trip.status === "CLOSED") {
        onOpenSettlement();
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to update trip status",
        "error",
      );
    } finally {
      setLifecycleLoading(false);
    }
  }

  const budgetPct =
    trip.budgetMinor && trip.budgetMinor > 0
      ? Math.min(100, Math.round((totalCostMinor / trip.budgetMinor) * 100))
      : null;

  const selectedEntryStopObj = memberEntryStopId
    ? stops.find((s) => s.id === memberEntryStopId)
    : null;
  const selectedExitStopObj = memberExitStopId
    ? stops.find((s) => s.id === memberExitStopId)
    : null;

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Total Trip Spend</div>
          <div className="mt-1.5 text-2xl font-bold font-mono-num">
            {formatCurrency(totalCostMinor, trip.baseCurrency)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">
            {expenses.length} expenses · {trip.startDate} to {trip.endDate}
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">
            Your Net Balance ({currentMember?.displayName})
          </div>
          <div
            className={`mt-1.5 text-2xl font-bold font-mono-num ${
              myBalance > 0
                ? "text-emerald-400"
                : myBalance < 0
                  ? "text-rose-400"
                  : "text-[var(--text-primary)]"
            }`}
          >
            {myBalance > 0 ? "+" : ""}
            {formatCurrency(myBalance, trip.baseCurrency)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">
            {myBalance > 0
              ? "Owed to you by the group"
              : myBalance < 0
                ? "You owe the group"
                : "All settled up"}
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Trip Budget</span>
            {budgetPct !== null && (
              <span className="font-mono-num font-semibold">{budgetPct}%</span>
            )}
          </div>
          {trip.budgetMinor ? (
            <>
              <div className="mt-1.5 text-2xl font-bold font-mono-num">
                {formatCurrency(trip.budgetMinor, trip.baseCurrency)}
              </div>
              <div className="mt-2 h-2 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    totalCostMinor > trip.budgetMinor
                      ? "bg-rose-500"
                      : budgetPct && budgetPct > 80
                        ? "bg-amber-400"
                        : "bg-emerald-400"
                  }`}
                  style={{ width: `${budgetPct ?? 0}%` }}
                />
              </div>
            </>
          ) : (
            <div className="mt-2 text-xs text-[var(--text-muted)]">
              No budget cap set. {perms.canEditTripSettings ? "Set one in Settings." : ""}
            </div>
          )}
        </Card>

        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Group &amp; Policy</div>
          <div className="mt-1.5 text-2xl font-bold font-mono-num">
            {activeCount}{" "}
            <span className="text-sm font-normal text-[var(--text-muted)]">
              active
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <span>{leftCount > 0 ? `${leftCount} left ·` : ""}</span>
            <Badge tone="indigo">{trip.permissionPreset}</Badge>
          </div>
        </Card>
      </div>

      {/* Invite & Admin Action Strip */}
      <Card className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="text-xs font-semibold flex items-center gap-1.5">
            <Users className="h-4 w-4 text-cyan-400" />
            Invite Group Members
          </div>
          <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
            Code{" "}
            <span className="font-mono-num text-cyan-400 font-semibold">
              {trip.inviteCode}
            </span>{" "}
            · {inviteUrl}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button size="sm" variant="secondary" onClick={copyInviteLink}>
            {copiedInvite ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied Link
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Invite Link
              </>
            )}
          </Button>
          {perms.canEditTripSettings && (
            <>
              {trip.status === "ACTIVE" && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={openSettingsModal}
                >
                  <Settings className="h-3.5 w-3.5" />
                  Trip Settings
                </Button>
              )}
              <Button
                size="sm"
                variant={trip.status === "ACTIVE" ? "emerald" : "secondary"}
                onClick={handleToggleTripStatus}
                disabled={lifecycleLoading}
              >
                {trip.status === "ACTIVE" ? (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    {lifecycleLoading ? "Closing..." : "Close Trip & Settle"}
                  </>
                ) : (
                  <>
                    <Unlock className="h-3.5 w-3.5" />
                    {lifecycleLoading ? "Reopening..." : "Reopen Trip"}
                  </>
                )}
              </Button>
            </>
          )}
        </div>
      </Card>

      {/* Main Split: Running Net Balances + Activity Log */}
      <div className="grid gap-6 lg:grid-cols-[1.35fr_0.85fr]">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold">Live Group Balances</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Net balance = Paid − Consumed + Settlements Sent − Settlements Received
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {balances.map((b) => {
              const memberObj = members.find((m) => m.id === b.memberId)!;
              const isMe = currentMember?.id === b.memberId;
              const canEdit = perms.canManageMembers || isMe;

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
                            {formatCurrency(b.expenseConsumedMinor, trip.baseCurrency)}
                          </strong>
                        </span>
                        {memberObj.entryStopId && (
                          <span className="text-cyan-400">
                            Joins at {stopNameById.get(memberObj.entryStopId) ?? "Stop"}
                          </span>
                        )}
                        {memberObj.exitStopId && (
                          <span className="text-amber-400">
                            Exits at {stopNameById.get(memberObj.exitStopId) ?? "Stop"}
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
                            ? "text-emerald-400"
                            : b.netBalanceMinor < 0
                              ? "text-rose-400"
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
                      {isMe && perms.canLeaveSelf && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => openLeaveModal(memberObj)}
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          Leave Trip
                        </Button>
                      )}

                      {!isMe &&
                        perms.canManageMembers &&
                        !memberObj.isCreator &&
                        trip.status === "ACTIVE" &&
                        (memberObj.status === "ACTIVE" ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => openLeaveModal(memberObj)}
                          >
                            <UserMinus className="h-3.5 w-3.5 text-amber-400" />
                            Mark Left
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={reactivatingId === memberObj.id}
                            onClick={() => handleReactivateMember(memberObj)}
                          >
                            <RotateCcw className="h-3.5 w-3.5 text-emerald-400" />
                            {reactivatingId === memberObj.id
                              ? "Updating..."
                              : "Reactivate"}
                          </Button>
                        ))}

                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openMemberEditor(memberObj)}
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

        {/* Live Activity Feed */}
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Activity className="h-4 w-4 text-cyan-400" />
              Live Activity Feed
            </h2>
            <span className="text-[11px] text-[var(--text-muted)] font-mono-num">
              v{trip.eventVersion}
            </span>
          </div>
          <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
            {activityLogs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No activity logged yet.</p>
            ) : (
              activityLogs.slice(0, 100).map((log) => (
                <div
                  key={log.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-3 py-2.5 text-xs"
                >
                  <p className="text-[var(--text-primary)]">{log.summary}</p>
                  <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                    {new Date(log.createdAt).toLocaleString("en-IN", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: trip.timezone,
                    })}
                  </p>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      {/* Edit Member Modal */}
      <Modal
        open={Boolean(editingMember)}
        onClose={() => setEditingMember(null)}
        title={`Manage ${editingMember?.displayName ?? "Member"}`}
        subtitle={
          perms.canManageMembers && trip.status === "ACTIVE"
            ? "Adjust role, stop participation bounds, or join/leave timestamps."
            : "Update display name or UPI ID."
        }
      >
        <form onSubmit={handleSaveMember} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Display Name
            </label>
            <Input
              required
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              UPI ID (for INR QR &amp; deep-link payouts)
            </label>
            <Input
              placeholder="e.g. name@okaxis"
              value={memberUpi}
              onChange={(e) => setMemberUpi(e.target.value)}
            />
          </div>

          {perms.canManageMembers && trip.status !== "ACTIVE" && editingMember && (
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              Trip is closed. Reopen the trip to edit member roles, status, or
              stop participation bounds; display name and UPI ID remain editable.
            </div>
          )}

          {perms.canManageMembers && trip.status === "ACTIVE" && editingMember && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Role
                  </label>
                  <Select
                    disabled={editingMember.isCreator}
                    value={memberRole}
                    onChange={(e) =>
                      setMemberRole(e.target.value as "ADMIN" | "MEMBER")
                    }
                  >
                    <option value="MEMBER">Member</option>
                    <option value="ADMIN">Trip Admin</option>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Participation Status
                  </label>
                  <Select
                    disabled={editingMember.isCreator}
                    value={memberStatus}
                    onChange={(e) =>
                      setMemberStatus(e.target.value as "ACTIVE" | "LEFT")
                    }
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="LEFT">Left Early / Inactive</option>
                  </Select>
                </div>
              </div>

              {editingMember.isCreator && (
                <p className="text-[11px] text-amber-400">
                  The Trip Creator is permanently an active Admin and cannot be demoted or marked Left.
                </p>
              )}

              {/* Stop participation bounds */}
              <div className="grid gap-3 sm:grid-cols-2 border-t border-[var(--border-subtle)] pt-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Joins Route At Stop (opt.)
                  </label>
                  <Select
                    value={memberEntryStopId}
                    onChange={(e) => setMemberEntryStopId(e.target.value)}
                  >
                    <option value="">From Start (All Stops)</option>
                    {stops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.orderIndex + 1}. {stopNameById.get(s.id)}
                      </option>
                    ))}
                  </Select>
                  {selectedEntryStopObj?.arrivalAt && (
                    <button
                      type="button"
                      onClick={() => syncTimestampFromStop(selectedEntryStopObj.id, "entry")}
                      className="mt-1 text-[11px] text-cyan-400 hover:underline cursor-pointer"
                    >
                      Sync join time to {selectedEntryStopObj.name} arrival
                    </button>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Exits Route At Stop (opt.)
                  </label>
                  <Select
                    value={memberExitStopId}
                    onChange={(e) => setMemberExitStopId(e.target.value)}
                  >
                    <option value="">Through Final Stop</option>
                    {stops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.orderIndex + 1}. {stopNameById.get(s.id)}
                      </option>
                    ))}
                  </Select>
                  {selectedExitStopObj &&
                    (selectedExitStopObj.departureAt ||
                      selectedExitStopObj.arrivalAt) && (
                      <button
                        type="button"
                        onClick={() =>
                          syncTimestampFromStop(selectedExitStopObj.id, "exit")
                        }
                        className="mt-1 text-[11px] text-cyan-400 hover:underline cursor-pointer"
                      >
                        Sync exit time to {selectedExitStopObj.name} schedule
                      </button>
                    )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Joined Date &amp; Time ({trip.timezone})
                  </label>
                  <Input
                    type="datetime-local"
                    value={memberJoinedAt}
                    onChange={(e) => setMemberJoinedAt(e.target.value)}
                  />
                </div>
                {memberStatus === "LEFT" && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                      Left Date &amp; Time ({trip.timezone})
                    </label>
                    <Input
                      type="datetime-local"
                      value={memberLeftAt}
                      onChange={(e) => setMemberLeftAt(e.target.value)}
                    />
                  </div>
                )}
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div>
              {editingMember &&
                editingMember.id === currentMember?.id &&
                perms.canLeaveSelf && (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      const target = editingMember;
                      setEditingMember(null);
                      openLeaveModal(target);
                    }}
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Leave Trip Early
                  </Button>
                )}
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setEditingMember(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingMember}>
                {savingMember ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Leave Trip Early / Mark Member Left Modal */}
      <Modal
        open={Boolean(leavingTarget)}
        onClose={() => setLeavingTarget(null)}
        title={
          leavingTarget?.id === currentMember?.id
            ? "Leave Trip Early"
            : `Mark ${leavingTarget?.displayName ?? "Member"} as Left`
        }
        subtitle="Any expenses incurred after the leave time or exit stop will automatically exclude them."
      >
        <form onSubmit={handleConfirmLeave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Exits Route At Stop (optional)
            </label>
            <Select
              value={leaveExitStopId}
              onChange={(e) => setLeaveExitStopId(e.target.value)}
            >
              <option value="">Leave Immediately (by timestamp only)</option>
              {stops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.orderIndex + 1}. {stopNameById.get(s.id)}
                </option>
              ))}
            </Select>
            {leaveExitStopId && (() => {
              const st = stops.find((s) => s.id === leaveExitStopId);
              if (!st || (!st.departureAt && !st.arrivalAt)) return null;
              return (
                <button
                  type="button"
                  onClick={() =>
                    setLeaveDateTime(
                      formatDateTimeInputInZone(
                        st.departureAt ?? st.arrivalAt,
                        trip.timezone,
                      ),
                    )
                  }
                  className="mt-1 text-[11px] text-cyan-400 hover:underline cursor-pointer"
                >
                  Sync leave time to {st.name} schedule
                </button>
              );
            })()}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Leave Date &amp; Time ({trip.timezone})
            </label>
            <Input
              type="datetime-local"
              required
              value={leaveDateTime}
              onChange={(e) => setLeaveDateTime(e.target.value)}
            />
          </div>

          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
            Past expenses and existing shares stay untouched so everyone can settle balances cleanly.
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setLeavingTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={savingLeave}>
              <LogOut className="h-3.5 w-3.5" />
              {savingLeave
                ? "Updating..."
                : leavingTarget?.id === currentMember?.id
                  ? "Confirm Leave Trip"
                  : "Mark as Left"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Trip Settings & Permissions Modal */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Trip Settings, Budgets & Permissions"
        subtitle={`Base Currency: ${trip.baseCurrency} (${trip.hasExpenses ? "locked" : "editable"}) · Timezone: ${trip.timezone}`}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveSettings} className="space-y-4">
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
                    value={catBudgets[cat]}
                    onChange={(e) =>
                      setCatBudgets((prev) => ({ ...prev, [cat]: e.target.value }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Creator-only Permissions Policy */}
          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            {!perms.canEditPermissionsPolicy && (
              <p className="text-[11px] text-amber-400">
                Only the Trip Creator can modify group permission presets or custom rules.
              </p>
            )}
            <PermissionMatrixEditor
              preset={permissionPreset}
              policy={permissionsPolicy}
              disabled={!perms.canEditPermissionsPolicy}
              onChangePreset={setPermissionPreset}
              onChangePolicy={setPermissionsPolicy}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSettingsOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savingSettings}>
              {savingSettings ? "Saving..." : "Save Settings"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
