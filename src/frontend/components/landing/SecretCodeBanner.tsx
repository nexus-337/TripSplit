"use client";

import { useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import type { SessionInfoDTO } from "@/contracts/types";
import { useCopyToClipboard } from "@/frontend/hooks/useCopyToClipboard";
import { Badge, Button, Card } from "../ui/Primitives";

export function SecretCodeBanner({
  sessionInfo,
  onEnsureSecretCode,
  onOpenLogin,
  onLogout,
  onFallbackNotice,
}: {
  sessionInfo: SessionInfoDTO | null;
  onEnsureSecretCode: () => void;
  onOpenLogin: () => void;
  onLogout: () => void;
  onFallbackNotice: (msg: string) => void;
}) {
  const [secretVisible, setSecretVisible] = useState(false);
  const { copied, copy } = useCopyToClipboard(2000);

  return (
    <section className="mb-8">
      <Card className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-amber-500/12 p-2.5 text-amber-500 dark:text-amber-400 shrink-0">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold flex flex-wrap items-center gap-2">
              <span>Cross-Browser Secret Login Code</span>
              {sessionInfo?.authenticated && (
                <Badge tone="emerald">Active Session</Badge>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {sessionInfo?.authenticated && sessionInfo.secretCode
                ? "Save this secret code to log in from any other browser or recover all your trips if browser cache/cookies are cleared."
                : "Already created or joined trips on another browser? Log in with your secret code to restore all of them here."}
            </p>
            {sessionInfo?.authenticated && sessionInfo.secretCode && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-bold font-mono-num text-amber-600 dark:text-amber-300">
                  {secretVisible
                    ? sessionInfo.secretCode
                    : "TSK-••••-••••-••••"}
                </code>
                <button
                  type="button"
                  onClick={() => setSecretVisible((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {secretVisible ? (
                    <>
                      <EyeOff className="h-3 w-3" />
                      Hide
                    </>
                  ) : (
                    <>
                      <Eye className="h-3 w-3" />
                      Reveal
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!sessionInfo.secretCode) return;
                    void copy(sessionInfo.secretCode, {
                      onFallback: () =>
                        onFallbackNotice(
                          `Your secret login code: ${sessionInfo.secretCode}`,
                        ),
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-cyan-600 dark:text-cyan-400 hover:opacity-90 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy Code
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!sessionInfo?.authenticated && (
            <Button size="sm" variant="secondary" onClick={onEnsureSecretCode}>
              <KeyRound className="h-3.5 w-3.5 text-amber-400" />
              Get Secret Code
            </Button>
          )}
          <Button size="sm" variant="emerald" onClick={onOpenLogin}>
            <LogIn className="h-3.5 w-3.5" />
            Login with Secret Code
          </Button>
          {sessionInfo?.authenticated && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSecretVisible(false);
                onLogout();
              }}
              title="Sign out of this browser"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </Button>
          )}
        </div>
      </Card>
    </section>
  );
}
