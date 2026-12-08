"use client";

import { useState } from "react";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { apiClient, clearCachedTrips, setCachedTrips } from "@/frontend/lib/api-client";
import { Button, buttonClassName, Card, Input } from "../../ui/Primitives";

export function WorkspaceLoadingSkeleton() {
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

export function WorkspaceAuthGate({
  needsJoinCode,
  loadError,
  onRetry,
  onRecovered,
}: {
  needsJoinCode: boolean;
  loadError: string | null;
  onRetry: () => void;
  onRecovered: (secretCode: string) => Promise<void>;
}) {
  const [recoverCodeInput, setRecoverCodeInput] = useState("");
  const [recoverBusy, setRecoverBusy] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  async function handleRecoverFromGate(e: React.FormEvent) {
    e.preventDefault();
    if (!recoverCodeInput.trim()) return;
    setRecoverBusy(true);
    setRecoverError(null);
    try {
      const res = await apiClient.recoverBySecretCode(recoverCodeInput);
      clearCachedTrips();
      setCachedTrips(res.trips);
      setRecoverCodeInput("");
      await onRecovered(res.secretCode);
    } catch (err) {
      setRecoverError(
        err instanceof Error
          ? err.message
          : "Could not log in with that secret code",
      );
    } finally {
      setRecoverBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center px-4">
      <Card className="max-w-md w-full p-6 text-center space-y-4">
        <h1 className="text-lg font-semibold">
          {needsJoinCode
            ? "Join or Log In to Access Workspace"
            : "Unable to Load Trip"}
        </h1>
        <p className="text-xs text-[var(--text-muted)]">
          {loadError ?? "Trip could not be found."}
        </p>

        {needsJoinCode && (
          <form
            onSubmit={handleRecoverFromGate}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-left space-y-2.5"
          >
            <div className="text-xs font-semibold flex items-center gap-1.5 text-[var(--text-primary)]">
              <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
              Already a member on another browser?
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Enter your Secret Login Code to restore your session and all of
              your trips.
            </p>
            <Input
              required
              placeholder="TSK-XXXX-XXXX-XXXX"
              value={recoverCodeInput}
              onChange={(e) => setRecoverCodeInput(e.target.value.toUpperCase())}
              className="font-mono-num uppercase"
            />
            {recoverError && (
              <p className="text-[11px] text-rose-500 dark:text-rose-400">
                {recoverError}
              </p>
            )}
            <Button
              type="submit"
              size="sm"
              className="w-full"
              disabled={recoverBusy}
            >
              {recoverBusy ? "Restoring session..." : "Login with Secret Code"}
            </Button>
          </form>
        )}

        <div className="flex justify-center gap-2">
          <Link href="/" className={buttonClassName("secondary", "md")}>
            Back to Home
          </Link>
          <Button onClick={onRetry}>Retry</Button>
        </div>
      </Card>
    </div>
  );
}
