"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  Sparkles,
  Wifi,
} from "lucide-react";
import type { TripWorkspaceDTO } from "@/contracts/types";
import type { EvaluatedTripPermissions } from "@/domain/permissions";
import type { TripStageBanner } from "@/domain/route";
import { useCopyToClipboard } from "@/frontend/hooks/useCopyToClipboard";
import { ThemeToggle } from "../../ThemeToggle";
import { Badge, Button } from "../../ui/Primitives";
import type { WorkspaceTab, WorkspaceTabMeta } from "./tabs";

export function WorkspaceHeader({
  workspace,
  permissions,
  stageBanner,
  tabs,
  activeTab,
  syncing,
  onSelectTab,
  onOpenSecretModal,
  onDemoActorSwitch,
  onRefresh,
  onQuickAddExpense,
  onNotify,
}: {
  workspace: TripWorkspaceDTO;
  permissions: EvaluatedTripPermissions;
  stageBanner: TripStageBanner;
  tabs: WorkspaceTabMeta[];
  activeTab: WorkspaceTab;
  syncing: boolean;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenSecretModal: () => void;
  onDemoActorSwitch: (memberId: string) => void;
  onRefresh: () => void;
  onQuickAddExpense: () => void;
  onNotify: (msg: string) => void;
}) {
  const { trip, members, currentMember } = workspace;
  const { copied: copiedCode, copy } = useCopyToClipboard(1800);

  function handleCopyInvite() {
    const url = `${window.location.origin}/join/${trip.inviteCode}`;
    void copy(url, {
      onFallback: () => onNotify(`Invite code: ${trip.inviteCode}`),
    });
  }

  return (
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
              <span className="font-mono-num text-cyan-600 dark:text-cyan-400">
                {trip.inviteCode}
              </span>{" "}
              ·{" "}
              <span className="text-emerald-600 dark:text-emerald-400">
                {stageBanner.statusLabel}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {trip.isDemo && (
            <div className="flex items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 text-xs">
              <span className="hidden md:inline text-indigo-700 dark:text-indigo-300 font-medium">
                Acting as:
              </span>
              <select
                aria-label="Switch Demo User"
                value={currentMember?.id ?? ""}
                onChange={(e) => onDemoActorSwitch(e.target.value)}
                className="bg-transparent text-xs font-semibold text-indigo-700 dark:text-indigo-300 focus:outline-none cursor-pointer"
              >
                {members.map((m) => (
                  <option
                    key={m.id}
                    value={m.id}
                    className="bg-[var(--bg-surface)] text-[var(--text-primary)]"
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
            onClick={onOpenSecretModal}
            title="View your secret login code for cross-browser access"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 sm:px-3 text-xs font-medium hover:opacity-90 cursor-pointer"
          >
            <KeyRound className="h-3.5 w-3.5 text-amber-400" />
            <span className="hidden sm:inline">My Code</span>
          </button>

          <button
            type="button"
            onClick={handleCopyInvite}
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
            onClick={onRefresh}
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
                onClick={() => onSelectTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                  active
                    ? "bg-cyan-500 text-slate-950 font-semibold shadow-sm"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
                {Boolean(tab.badgeCount && tab.badgeCount > 0) && (
                  <span className="rounded-full bg-emerald-400 px-1.5 py-0.2 text-[10px] font-bold text-slate-950 font-mono-num">
                    {tab.badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {permissions.canCreateExpense && (
          <Button size="sm" onClick={onQuickAddExpense}>
            <Plus className="h-3.5 w-3.5" />
            Quick Add Expense
          </Button>
        )}
      </div>
    </header>
  );
}
