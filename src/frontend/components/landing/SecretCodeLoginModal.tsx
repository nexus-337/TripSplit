"use client";

import { useState } from "react";
import { LogIn } from "lucide-react";
import type { RecoverSessionResponseDTO } from "@/contracts/types";
import { apiClient, clearCachedTrips, setCachedTrips } from "@/frontend/lib/api-client";
import { Button, Input, Modal } from "../ui/Primitives";

export function SecretCodeLoginModal({
  open,
  existingTripCount,
  onClose,
  onRecovered,
}: {
  open: boolean;
  existingTripCount: number;
  onClose: () => void;
  onRecovered: (res: RecoverSessionResponseDTO) => void;
}) {
  const [codeInput, setCodeInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiClient.recoverBySecretCode(codeInput);
      clearCachedTrips();
      setCachedTrips(res.trips);
      setCodeInput("");
      onRecovered(res);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not log in with that code",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title="Login with Secret Code"
      subtitle="Enter your personal secret login code to restore all of your trips and browser cache here."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Secret Login Code
          </label>
          <Input
            required
            placeholder="e.g. TSK-4X9K-M2PQ-7R8W"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
            className="font-mono-num uppercase"
          />
        </div>

        {existingTripCount > 0 && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-[11px] text-amber-800 dark:text-amber-200">
            You currently have {existingTripCount} trip(s) in this browser. Make
            sure you saved your current secret code before switching accounts.
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="emerald" disabled={busy}>
            <LogIn className="h-3.5 w-3.5" />
            {busy ? "Restoring..." : "Restore All Trips"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
