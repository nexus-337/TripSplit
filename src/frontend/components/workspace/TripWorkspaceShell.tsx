"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { UserMinus } from "lucide-react";
import type { ExpenseDTO, TripWorkspaceDTO } from "@/contracts/types";
import { evaluateTripPermissions } from "@/domain/permissions";
import { computeCurrentTripStage } from "@/domain/route";
import { useWorkspaceSync } from "@/frontend/hooks/useWorkspaceSync";
import {
  apiClient,
  ApiClientError,
  setStoredDemoActorId,
} from "@/frontend/lib/api-client";
import { formatShortDateTime } from "@/frontend/lib/format";
import { TripWorkspaceProvider } from "@/frontend/lib/TripWorkspaceContext";
import { AnalyticsSettlementTab } from "./AnalyticsSettlementTab";
import { ChatTab } from "./ChatTab";
import { ExpenseModal } from "./ExpenseModal";
import { ExpensesTab } from "./ExpensesTab";
import { OverviewTab } from "./OverviewTab";
import { RouteTab } from "./RouteTab";
import { SecretCodeModal } from "./shell/SecretCodeModal";
import { buildWorkspaceTabs, type WorkspaceTab } from "./shell/tabs";
import {
  WorkspaceAuthGate,
  WorkspaceLoadingSkeleton,
} from "./shell/WorkspaceAuthGate";
import { WorkspaceHeader } from "./shell/WorkspaceHeader";
import { WorkspaceMobileNav } from "./shell/WorkspaceMobileNav";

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

  const [secretModalOpen, setSecretModalOpen] = useState(false);
  const [secretCode, setSecretCode] = useState<string | null>(null);
  const [secretLoading, setSecretLoading] = useState(false);

  const eventVersionRef = useRef<number>(0);
  const lastActivityAtRef = useRef<number>(Date.now());
  const seenMessageIdRef = useRef<string | null | undefined>(undefined);
  const fetchSeqRef = useRef<number>(0);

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
    async (opts?: { silent?: boolean; bypassFloor?: boolean }) => {
      const seq = ++fetchSeqRef.current;
      if (!opts?.silent) setSyncing(true);
      try {
        const data = await apiClient.getWorkspace(tripId);
        if (seq !== fetchSeqRef.current) return;
        if (!opts?.bypassFloor && data.trip.eventVersion < eventVersionRef.current) {
          return;
        }
        setWorkspace(data);
        eventVersionRef.current = data.trip.eventVersion;
        if (seenMessageIdRef.current === undefined) {
          seenMessageIdRef.current = data.messages.at(-1)?.id ?? null;
        }
        setLoadError(null);
        setNeedsJoinCode(false);
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        if (
          err instanceof ApiClientError &&
          (err.status === 401 || err.status === 403)
        ) {
          setNeedsJoinCode(true);
        }
        setLoadError(
          err instanceof Error ? err.message : "Failed to load trip workspace",
        );
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setSyncing(false);
        }
      }
    },
    [tripId],
  );

  useEffect(() => {
    setWorkspace(null);
    setLoading(true);
    setLoadError(null);
    setNeedsJoinCode(false);
    eventVersionRef.current = 0;
    seenMessageIdRef.current = undefined;
    void fetchWorkspace({ bypassFloor: true });
  }, [fetchWorkspace]);

  const refreshLatest = useCallback(
    () => fetchWorkspace({ silent: true }),
    [fetchWorkspace],
  );

  const handleAuthLost = useCallback(() => {
    setNeedsJoinCode(true);
    setLoadError(
      "Your session expired or was signed out. Enter your Secret Login Code to continue.",
    );
  }, []);

  useWorkspaceSync({
    tripId,
    enabled: Boolean(workspace) && !needsJoinCode,
    eventVersionRef,
    lastActivityAtRef,
    onSyncDetected: refreshLatest,
    onAuthLost: handleAuthLost,
  });

  const handleWorkspaceUpdated = useCallback(
    (updater: TripWorkspaceDTO | ((prev: TripWorkspaceDTO) => TripWorkspaceDTO)) => {
      setWorkspace((prev) => {
        const next =
          typeof updater === "function"
            ? prev
              ? updater(prev)
              : null
            : updater;
        if (next) {
          eventVersionRef.current = Math.max(
            eventVersionRef.current,
            next.trip.eventVersion,
          );
          lastActivityAtRef.current = Date.now();
        }
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    if (!workspace) return;
    if (activeTab === "chat") {
      seenMessageIdRef.current = workspace.messages.at(-1)?.id ?? null;
    }
  }, [activeTab, workspace]);

  async function handleDemoActorSwitch(memberId: string) {
    try {
      const switched = await apiClient.switchDemoActor(tripId, memberId);
      setStoredDemoActorId(tripId, memberId);
      await fetchWorkspace({ silent: true, bypassFloor: true });
      showNotify(`Switched demo view to ${switched.displayName} (${switched.role})`);
    } catch (err) {
      showNotify(
        err instanceof Error ? err.message : "Could not switch demo role",
        "error",
      );
    }
  }

  async function openSecretCodeModal() {
    setSecretModalOpen(true);
    if (secretCode) return;
    setSecretLoading(true);
    try {
      const info = await apiClient.getSessionInfo();
      if (info.secretCode) {
        setSecretCode(info.secretCode);
      } else {
        const created = await apiClient.ensureSession();
        setSecretCode(created.secretCode);
      }
    } catch (err) {
      showNotify(
        err instanceof Error
          ? err.message
          : "Could not load your secret login code",
        "error",
      );
    } finally {
      setSecretLoading(false);
    }
  }

  const permissions = useMemo(() => {
    if (!workspace) return null;
    return evaluateTripPermissions({
      tripStatus: workspace.trip.status,
      preset: workspace.trip.permissionPreset,
      policy: workspace.trip.permissionsPolicy,
      member: workspace.currentMember,
    });
  }, [workspace]);

  if (loading) {
    return <WorkspaceLoadingSkeleton />;
  }

  if (!workspace || loadError || !permissions) {
    return (
      <WorkspaceAuthGate
        needsJoinCode={needsJoinCode}
        loadError={loadError}
        onRetry={() => void fetchWorkspace()}
        onRecovered={async (code) => {
          setSecretCode(code);
          await fetchWorkspace();
        }}
      />
    );
  }

  const { trip, stops, legs, currentMember, messages } = workspace;
  const unreadChatCount = (() => {
    if (activeTab === "chat" || seenMessageIdRef.current === undefined) {
      return 0;
    }
    if (seenMessageIdRef.current === null) {
      return messages.length;
    }
    const seenIdx = messages.findIndex((m) => m.id === seenMessageIdRef.current);
    return seenIdx === -1 ? messages.length : messages.length - 1 - seenIdx;
  })();

  const stageBanner = computeCurrentTripStage({ trip, stops, legs });
  const tabs = buildWorkspaceTabs(unreadChatCount);

  function openNewExpenseModal() {
    setEditingExpense(null);
    setExpenseModalOpen(true);
  }

  return (
    <TripWorkspaceProvider
      value={{
        workspace,
        permissions,
        applyWorkspaceUpdate: handleWorkspaceUpdated,
        refreshLatest,
        notify: showNotify,
      }}
    >
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-24 sm:pb-12">
        <WorkspaceHeader
          workspace={workspace}
          permissions={permissions}
          stageBanner={stageBanner}
          tabs={tabs}
          activeTab={activeTab}
          syncing={syncing}
          onSelectTab={setActiveTab}
          onOpenSecretModal={() => void openSecretCodeModal()}
          onDemoActorSwitch={(id) => void handleDemoActorSwitch(id)}
          onRefresh={() => void fetchWorkspace({ bypassFloor: true })}
          onQuickAddExpense={openNewExpenseModal}
          onNotify={showNotify}
        />

        {toast && (
          <div className="fixed top-20 right-4 z-50 max-w-sm no-print">
            <div
              className={`rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl backdrop-blur-md ${
                toast.tone === "error"
                  ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
                  : "border-cyan-500/40 bg-[var(--bg-surface)]/95 text-cyan-700 dark:text-cyan-200"
              }`}
            >
              {toast.message}
            </div>
          </div>
        )}

        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-4">
          {currentMember?.status === "LEFT" && (
            <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2.5">
              <UserMinus className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
              <span>
                You left this trip early
                {currentMember.leftAt
                  ? ` on ${formatShortDateTime(currentMember.leftAt, trip.timezone)}`
                  : ""}
                . New expenses after you left won&apos;t include you, and you can
                still chat and settle your balance.
              </span>
            </div>
          )}

          {activeTab === "overview" && (
            <OverviewTab onOpenSettlement={() => setActiveTab("analytics")} />
          )}
          {activeTab === "route" && <RouteTab />}
          {activeTab === "expenses" && (
            <ExpensesTab
              onOpenNewExpense={openNewExpenseModal}
              onEditExpense={(exp) => {
                setEditingExpense(exp);
                setExpenseModalOpen(true);
              }}
            />
          )}
          {activeTab === "chat" && <ChatTab />}
          {activeTab === "analytics" && <AnalyticsSettlementTab />}
        </main>

        <WorkspaceMobileNav
          tabs={tabs}
          activeTab={activeTab}
          canCreateExpense={permissions.canCreateExpense}
          onSelectTab={setActiveTab}
          onQuickAddExpense={openNewExpenseModal}
        />

        <SecretCodeModal
          open={secretModalOpen}
          secretCode={secretCode}
          loading={secretLoading}
          onClose={() => setSecretModalOpen(false)}
          onFallbackNotify={showNotify}
        />

        <ExpenseModal
          open={expenseModalOpen}
          onClose={() => {
            setExpenseModalOpen(false);
            setEditingExpense(null);
          }}
          editingExpense={editingExpense}
        />
      </div>
    </TripWorkspaceProvider>
  );
}
