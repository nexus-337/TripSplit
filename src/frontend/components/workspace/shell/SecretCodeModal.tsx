"use client";

import { useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { useCopyToClipboard } from "@/frontend/hooks/useCopyToClipboard";
import { Button, Modal } from "../../ui/Primitives";

export function SecretCodeModal({
  open,
  secretCode,
  loading,
  onClose,
  onFallbackNotify,
}: {
  open: boolean;
  secretCode: string | null;
  loading: boolean;
  onClose: () => void;
  onFallbackNotify: (msg: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  const { copied, copy } = useCopyToClipboard(2000);

  return (
    <Modal
      open={open}
      onClose={() => {
        setVisible(false);
        onClose();
      }}
      title="Your Secret Login Code"
      subtitle="Use this code to log in from any other browser or restore all of your trips if browser cache/cookies are cleared."
    >
      <div className="space-y-4">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
          <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300 mb-1.5">
            Personal Cross-Browser Recovery Key
          </div>
          {loading ? (
            <div className="text-xs text-[var(--text-muted)]">Loading code...</div>
          ) : secretCode ? (
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-base sm:text-lg font-bold tracking-wider text-[var(--text-primary)]">
                {visible ? secretCode : "TSK-••••-••••-••••"}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setVisible((v) => !v)}
                >
                  {visible ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      Hide
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      Reveal
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    void copy(secretCode, {
                      onFallback: () =>
                        onFallbackNotify(`Secret Code: ${secretCode}`),
                    });
                  }}
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </>
                  )}
                </Button>
              </div>
            </div>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">
              Could not retrieve secret code.
            </div>
          )}
        </div>
        <p className="text-xs text-[var(--text-muted)]">
          Keep this code private — anyone with it can access all trips linked to
          your session and restore your memberships, roles, and trip list on
          another device.
        </p>
      </div>
    </Modal>
  );
}
