"use client";

import { Plus } from "lucide-react";
import type { WorkspaceTab, WorkspaceTabMeta } from "./tabs";

export function WorkspaceMobileNav({
  tabs,
  activeTab,
  canCreateExpense,
  onSelectTab,
  onQuickAddExpense,
}: {
  tabs: WorkspaceTabMeta[];
  activeTab: WorkspaceTab;
  canCreateExpense: boolean;
  onSelectTab: (tab: WorkspaceTab) => void;
  onQuickAddExpense: () => void;
}) {
  return (
    <>
      {canCreateExpense && (
        <button
          type="button"
          onClick={onQuickAddExpense}
          aria-label="Quick Add Expense"
          className="fixed bottom-20 right-4 z-30 flex h-12 items-center gap-1.5 rounded-full bg-cyan-500 px-4 text-xs font-bold text-slate-950 shadow-xl shadow-cyan-500/30 sm:hidden cursor-pointer no-print"
        >
          <Plus className="h-4 w-4" />
          Expense
        </button>
      )}

      <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md sm:hidden no-print">
        <div className="grid grid-cols-5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`relative flex flex-col items-center justify-center py-2.5 text-[11px] font-medium cursor-pointer ${
                  active ? "text-cyan-500 dark:text-cyan-400" : "text-[var(--text-muted)]"
                }`}
              >
                <Icon className="h-4 w-4 mb-0.5" />
                {tab.label}
                {Boolean(tab.badgeCount && tab.badgeCount > 0) && (
                  <span className="absolute top-1.5 right-3 h-2 w-2 rounded-full bg-emerald-400" />
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
