"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BarChart3,
  Check,
  Copy,
  LayoutDashboard,
  MapPin,
  Plus,
  Receipt,
  RefreshCw,
  Sparkles,
  Wifi,
} from "lucide-react";
import type { ExpenseDTO, TripWorkspaceDTO } from "@/contracts/types";
import { evaluateTripPermissions } from "@/domain/permissions";
import { computeCurrentTripStage } from "@/domain/route";
import {
  apiClient,
  ApiClientError,
  setStoredDemoActorId,
} from "@/frontend/lib/api-client";
import { ThemeToggle } from "../ThemeToggle";
import { Badge, Button, Card } from "../ui/Primitives";
import { AnalyticsSettlementTab } from "./AnalyticsSettlementTab";
import { ExpenseModal } from "./ExpenseModal";
import { ExpensesTab } from "./ExpensesTab";
import { OverviewTab } from "./OverviewTab";
import { RouteTab } from "./RouteTab";

type WorkspaceTab = "overview" | "route" | "expenses" | "analytics";

export function TripWorkspaceShell({ tripId }: { tripId: string }) {
  const [workspace, setWorkspace] = useState<TripWorkspaceDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [needsJoinCode, setNeedsJoinCode] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview");
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseDTO | null>(null);

  const [toast, setToast] = useState<{
    message: string;
    tone: "info" | "error";
  } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const eventVersionRef = useRef<number>(0);
  const lastActivityAtRef = useRef<number>(Date.now());

  const showNotify = useCallback(
    (message: string, tone: "info" | "error" = "info") => {
      setToast({ message, tone });
      setTimeout(() => {
        setToast((cur) => (cur?.message === message ? null : cur));
      }, 3800);
    },
    [],
  );

  const fetchWorkspace = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setSyncing(true);
      try {
        const data = await apiClient.getWorkspace(tripId);
        setWorkspace(data);
        eventVersionRef.current = data.trip.eventVersion;
        setLoadError(null);
        setNeedsJoinCode(false);
      } catch (err) {
        if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) {
          setNeedsJoinCode(true);
        }
        setLoadError(
          err instanceof Error ? err.message : "Failed to load trip workspace",
        );
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [tripId],
  );

  useEffect(() => {
    fetchWorkspace();
  }, [fetchWorkspace]);

  // Track recent local interaction for adaptive polling cadence
  useEffect(() => {
    const bump = () => {
      lastActivityAtRef.current = Date.now();
    };
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    return () => {
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, []);

  // Multi-tab BroadcastChannel + visibility-aware adaptive delta sync
  useEffect(() => {
    if (!workspace) return;

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(`tripsplit:${tripId}`);
      channel.onmessage = (event) => {
        if (
          event.data?.type === "TRIP_UPDATED" &&
          Number(event.data?.eventVersion) > eventVersionRef.current
        ) {
          fetchWorkspace({ silent: true });
        }
      };
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let generation = 0;
    let syncInFlight = false;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const runSync = async () => {
      if (cancelled || syncInFlight) return;
      syncInFlight = true;
      try {
        const sync = await apiClient.syncCheck(tripId, eventVersionRef.current);
        if (!cancelled && sync.changed) {
          await fetchWorkspace({ silent: true });
        }
      } catch {
        // Ignore transient network poll failures
      } finally {
        syncInFlight = false;
      }
    };

    const scheduleNext = (expectedGen: number) => {
      if (cancelled || expectedGen !== generation) return;
      if (document.visibilityState === "hidden") return;
      clearTimer();
      const idleMs = Date.now() - lastActivityAtRef.current;
      const delay = idleMs > 60_000 ? 15_000 : 5_000;
      timer = setTimeout(async () => {
        timer = null;
        if (
          cancelled ||
          expectedGen !== generation ||
          document.visibilityState === "hidden"
        ) {
          return;
        }
        await runSync();
        scheduleNext(expectedGen);
      }, delay);
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        generation += 1;
        const myGen = generation;
        clearTimer();
        void runSync();
        scheduleNext(myGen);
      } else {
        generation += 1;
        clearTimer();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    scheduleNext(generation);

    return () => {
      cancelled = true;
      generation += 1;
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      channel?.close();
    };
  }, [tripId, workspace?.trip.id, fetchWorkspace]);

  function handleWorkspaceUpdated(next: TripWorkspaceDTO) {
    setWorkspace(next);
    eventVersionRef.current = next.trip.eventVersion;
    lastActivityAtRef.current = Date.now();
  }

  async function handleDemoActorSwitch(memberId: string) {
    try {
      const switched = await apiClient.switchDemoActor(tripId, memberId);
      setStoredDemoActorId(tripId, memberId);
      await fetchWorkspace({ silent: true });
      showNotify(`Switched demo view to ${switched.displayName} (${switched.role})`);
    } catch (err) {
      showNotify(
        err instanceof Error ? err.message : "Could not switch demo role",
        "error",
      );
    }
  }

  async function copyCode() {
    if (!workspace) return;
    const url = `${window.location.origin}/join/${workspace.trip.inviteCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      showNotify(`Invite code: ${workspace.trip.inviteCode}`);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] px-4 py-12">
        <div className="mx-auto max-w-6xl space-y-4">
          <div className="h-14 rounded-2xl bg-[var(--bg-surface)] animate-pulse" />
          <div className="grid gap-4 sm:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-28 rounded-2xl bg-[var(--bg-surface)] animate-pulse"
              />
            ))}
          </div>
          <div className="h-80 rounded-2xl bg-[var(--bg-surface)] animate-pulse" />
        </div>
      </div>
    );
  }

  if (!workspace || loadError) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center px-4">
        <Card className="max-w-md w-full p-6 text-center space-y-4">
          <h1 className="text-lg font-semibold">
            {needsJoinCode ? "Join Trip to Access Workspace" : "Unable to Load Trip"}
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            {loadError ?? "Trip could not be found."}
          </p>
          <div className="flex justify-center gap-2">
            <Link href="/">
              <Button variant="secondary">Back to Home</Button>
            </Link>
            <Button onClick={() => fetchWorkspace()}>Retry</Button>
          </div>
        </Card>
      </div>
    );
  }

  const { trip, members, stops, legs, currentMember } = workspace;

  const perms = evaluateTripPermissions({
    tripStatus: trip.status,
    preset: trip.permissionPreset,
    policy: trip.permissionsPolicy,
    member: currentMember,
  });
  const stageBanner = computeCurrentTripStage({ trip, stops, legs });

  const tabs: Array<{
    id: WorkspaceTab;
    label: string;
    icon: typeof LayoutDashboard;
  }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "route", label: "Route", icon: MapPin },
    { id: "expenses", label: "Expenses", icon: Receipt },
    { id: "analytics", label: "Settle", icon: BarChart3 },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-24 sm:pb-12">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 backdrop-blur-md no-print">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/"
              title="Back to TripSplit Home"
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm sm:text-base font-bold">
                  {trip.name}
                </h1>
                <Badge tone={trip.status === "CLOSED" ? "amber" : "emerald"}>
                  {trip.status}
                </Badge>
                {trip.isDemo && (
                  <Badge tone="indigo" className="hidden sm:inline-flex">
                    <Sparkles className="h-3 w-3" />
                    Demo Sandbox
                  </Badge>
                )}
              </div>
              <p className="truncate text-[11px] text-[var(--text-muted)]">
                {trip.origin} → {trip.destination}
                {trip.tripType === "ROUND_TRIP" ? ` → ${trip.origin}` : ""} ·{" "}
                {trip.baseCurrency} · Code{" "}
                <span className="font-mono-num text-cyan-400">
                  {trip.inviteCode}
                </span>{" "}
                · <span className="text-emerald-400">{stageBanner.statusLabel}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Demo Evaluator Switcher */}
            {trip.isDemo && (
              <div className="flex items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 text-xs">
                <span className="hidden md:inline text-indigo-300 font-medium">
                  Acting as:
                </span>
                <select
                  aria-label="Switch Demo User"
                  value={currentMember?.id ?? ""}
                  onChange={(e) => handleDemoActorSwitch(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-indigo-300 focus:outline-none cursor-pointer"
                >
                  {members.map((m) => (
                    <option
                      key={m.id}
                      value={m.id}
                      className="bg-[#0f1623] text-slate-100"
                    >
                      {m.displayName} ({m.isCreator ? "Creator" : m.role}
                      {m.status === "LEFT" ? " · Left" : ""})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={copyCode}
              title="Copy shareable invite link"
              className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-medium hover:opacity-90 cursor-pointer"
            >
              {copiedCode ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-cyan-400" />
                  Share
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => fetchWorkspace()}
              title="Live synced — click to refresh now"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Wifi className="h-3.5 w-3.5 text-emerald-400" />
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncing ? "animate-spin text-cyan-400" : ""}`}
              />
            </button>

            <ThemeToggle />
          </div>
        </div>

        {/* Desktop Tab Bar */}
        <div className="mx-auto hidden max-w-6xl items-center justify-between px-4 pb-2.5 sm:flex sm:px-6">
          <nav className="flex gap-1.5 rounded-xl bg-[var(--bg-surface)] p-1 border border-[var(--border-subtle)]">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                    active
                      ? "bg-cyan-500 text-slate-950 font-semibold shadow-sm"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {perms.canCreateExpense && (
            <Button
              size="sm"
              onClick={() => {
                setEditingExpense(null);
                setExpenseModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Quick Add Expense
            </Button>
          )}
        </div>
      </header>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-20 right-4 z-50 max-w-sm no-print">
          <div
            className={`rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl backdrop-blur-md ${
              toast.tone === "error"
                ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
                : "border-cyan-500/40 bg-[#0f1623]/95 text-cyan-200"
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {activeTab === "overview" && (
          <OverviewTab
            workspace={workspace}
            onWorkspaceUpdated={handleWorkspaceUpdated}
            onNotify={showNotify}
            onOpenSettlement={() => setActiveTab("analytics")}
          />
        )}
        {activeTab === "route" && (
          <RouteTab
            workspace={workspace}
            onWorkspaceUpdated={handleWorkspaceUpdated}
            onRefreshLatest={() => fetchWorkspace({ silent: true })}
            onNotify={showNotify}
          />
        )}
        {activeTab === "expenses" && (
          <ExpensesTab
            workspace={workspace}
            onOpenNewExpense={() => {
              setEditingExpense(null);
              setExpenseModalOpen(true);
            }}
            onEditExpense={(exp) => {
              setEditingExpense(exp);
              setExpenseModalOpen(true);
            }}
            onWorkspaceUpdated={handleWorkspaceUpdated}
            onRefreshLatest={() => fetchWorkspace({ silent: true })}
            onNotify={showNotify}
          />
        )}
        {activeTab === "analytics" && (
          <AnalyticsSettlementTab
            workspace={workspace}
            onWorkspaceUpdated={handleWorkspaceUpdated}
            onNotify={showNotify}
          />
        )}
      </main>

      {/* Mobile Floating Quick Add Button */}
      {perms.canCreateExpense && (
        <button
          type="button"
          onClick={() => {
            setEditingExpense(null);
            setExpenseModalOpen(true);
          }}
          aria-label="Quick Add Expense"
          className="fixed bottom-20 right-4 z-30 flex h-12 items-center gap-1.5 rounded-full bg-cyan-500 px-4 text-xs font-bold text-slate-950 shadow-xl shadow-cyan-500/30 sm:hidden cursor-pointer no-print"
        >
          <Plus className="h-4 w-4" />
          Expense
        </button>
      )}

      {/* Mobile Bottom Nav */}
      <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md sm:hidden no-print">
        <div className="grid grid-cols-4">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex flex-col items-center justify-center py-2.5 text-[11px] font-medium cursor-pointer ${
                  active ? "text-cyan-400" : "text-[var(--text-muted)]"
                }`}
              >
                <Icon className="h-4 w-4 mb-0.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Shared Quick Expense Modal */}
      <ExpenseModal
        open={expenseModalOpen}
        onClose={() => {
          setExpenseModalOpen(false);
          setEditingExpense(null);
        }}
        workspace={workspace}
        editingExpense={editingExpense}
        onWorkspaceUpdated={handleWorkspaceUpdated}
        onRefreshLatest={() => fetchWorkspace({ silent: true })}
        onNotify={showNotify}
      />
    </div>
  );
}
