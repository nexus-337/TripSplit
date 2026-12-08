"use client";

import { LogIn, Sparkles } from "lucide-react";
import { ThemeToggle } from "../ThemeToggle";
import { Button } from "../ui/Primitives";

export function LandingHeader({
  demoLoading,
  onOpenLogin,
  onLaunchDemo,
}: {
  demoLoading: boolean;
  onOpenLogin: () => void;
  onLaunchDemo: () => void;
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950 font-bold shadow-md shadow-cyan-500/20">
            TS
          </div>
          <div>
            <span className="text-base font-bold tracking-tight">TripSplit</span>
            <span className="ml-2 hidden rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-medium text-cyan-600 dark:text-cyan-400 sm:inline-block">
              Smart Group Ledger
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={onOpenLogin}>
            <LogIn className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Secret Code Login</span>
            <span className="sm:hidden">Login</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={onLaunchDemo}
            disabled={demoLoading}
          >
            <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden sm:inline">
              {demoLoading ? "Launching..." : "Live Rajasthan Demo"}
            </span>
            <span className="sm:hidden">Demo</span>
          </Button>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
