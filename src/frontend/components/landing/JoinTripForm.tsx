"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Calendar, KeyRound } from "lucide-react";
import { apiClient, clearCachedTrips } from "@/frontend/lib/api-client";
import { extractInviteCode } from "@/frontend/lib/format";
import { Button, Card, Input } from "../ui/Primitives";

export function JoinTripForm({
  onError,
}: {
  onError: (msg: string | null) => void;
}) {
  const router = useRouter();
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinName, setJoinName] = useState("");
  const [joinUpiId, setJoinUpiId] = useState("");
  const [joinLoading, setJoinLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onError(null);
    setJoinLoading(true);
    try {
      const code = extractInviteCode(joinCodeInput);
      const res = await apiClient.joinTrip({
        inviteCode: code,
        displayName: joinName,
        upiId: joinUpiId,
      });
      clearCachedTrips();
      router.push(`/trips/${res.tripId}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not join trip");
      setJoinLoading(false);
    }
  }

  return (
    <Card className="p-5 sm:p-6 flex flex-col justify-between h-fit">
      <div>
        <div className="mb-5">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-emerald-400" />
            Join an Ongoing Trip
          </h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Paste an invite link or code. Your join timestamp is recorded
            automatically so earlier expenses aren&apos;t billed to you.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Invite Code or Link
            </label>
            <Input
              required
              placeholder="e.g. RAJDEMO or https://.../join/..."
              value={joinCodeInput}
              onChange={(e) => setJoinCodeInput(e.target.value)}
              className="font-mono-num uppercase"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Your Display Name
            </label>
            <Input
              required
              placeholder="e.g. Neha"
              value={joinName}
              onChange={(e) => setJoinName(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              UPI ID (optional)
            </label>
            <Input
              placeholder="e.g. neha@ybl"
              value={joinUpiId}
              onChange={(e) => setJoinUpiId(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            variant="emerald"
            size="lg"
            className="w-full"
            disabled={joinLoading}
          >
            {joinLoading ? "Joining Trip..." : "Join Trip"}
          </Button>
        </form>
      </div>

      <div className="mt-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs text-[var(--text-muted)]">
        <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
          <Calendar className="h-3.5 w-3.5 text-cyan-400" />
          Evaluator Tip
        </div>
        <p className="mt-1">
          Try code{" "}
          <span className="font-mono-num text-cyan-600 dark:text-cyan-400">
            RAJDEMO
          </span>{" "}
          or click <strong>Try Interactive Demo</strong> above for an isolated
          sandbox with Aman (Creator), Riya, Karan &amp; late-joiner Neha.
        </p>
      </div>
    </Card>
  );
}
