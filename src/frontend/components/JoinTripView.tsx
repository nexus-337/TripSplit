"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Calendar, MapPin, Users } from "lucide-react";
import { apiClient, clearCachedTrips } from "@/frontend/lib/api-client";
import { ThemeToggle } from "./ThemeToggle";
import { Badge, Button, buttonClassName, Card, Input } from "./ui/Primitives";

export function JoinTripView({ inviteCode }: { inviteCode: string }) {
  const router = useRouter();
  const [preview, setPreview] = useState<Awaited<
    ReturnType<typeof apiClient.getInvitePreview>
  > | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [upiId, setUpiId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    apiClient
      .getInvitePreview(inviteCode)
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Invalid invite link");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [inviteCode]);

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiClient.joinTrip({
        inviteCode,
        displayName,
        email,
        upiId,
      });
      clearCachedTrips();
      router.push(`/trips/${res.tripId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join trip");
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] px-4 py-8">
      <div className="mx-auto max-w-md">
        <div className="mb-6 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-4 w-4" />
            Home
          </Link>
          <ThemeToggle />
        </div>

        <Card className="p-6">
          {loading ? (
            <div className="py-10 text-center text-sm text-[var(--text-muted)]">
              Looking up trip invite <span className="font-mono-num">{inviteCode}</span>...
            </div>
          ) : error && !preview ? (
            <div className="py-6 text-center">
              <p className="text-sm text-rose-400 mb-4">{error}</p>
              <Link href="/" className={buttonClassName("secondary", "md")}>
                Back to TripSplit
              </Link>
            </div>
          ) : preview ? (
            <>
              <div className="mb-5">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="cyan" className="font-mono-num">
                    {inviteCode.toUpperCase()}
                  </Badge>
                  <Badge tone={preview.status === "CLOSED" ? "amber" : "emerald"}>
                    {preview.status}
                  </Badge>
                </div>
                <h1 className="mt-3 text-xl font-bold">{preview.name}</h1>
                <div className="mt-2 flex flex-wrap gap-3 text-xs text-[var(--text-muted)]">
                  <span className="flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-cyan-400" />
                    {preview.origin} → {preview.destination}
                  </span>
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-indigo-400" />
                    {preview.startDate} to {preview.endDate}
                  </span>
                  <span className="flex items-center gap-1">
                    <Users className="h-3.5 w-3.5 text-emerald-400" />
                    {preview.memberCount} members
                  </span>
                </div>
              </div>

              {error && (
                <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                  {error}
                </div>
              )}

              <form onSubmit={handleJoin} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Your Display Name
                  </label>
                  <Input
                    required
                    placeholder="e.g. Neha"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    Email (optional)
                  </label>
                  <Input
                    type="email"
                    placeholder="neha@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                    UPI ID (optional, for receiving payouts)
                  </label>
                  <Input
                    placeholder="neha@ybl"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                  />
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-[11px] text-[var(--text-muted)]">
                  Your join time will be recorded right now. Past expenses before you joined won&apos;t be billed to you unless an Admin explicitly includes you.
                </div>

                <Button
                  type="submit"
                  variant="emerald"
                  size="lg"
                  className="w-full"
                  disabled={submitting || preview.status === "CLOSED"}
                >
                  {preview.status === "CLOSED"
                    ? "Trip is Closed"
                    : submitting
                      ? "Joining..."
                      : "Join Trip & Open Workspace"}
                </Button>
              </form>
            </>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
