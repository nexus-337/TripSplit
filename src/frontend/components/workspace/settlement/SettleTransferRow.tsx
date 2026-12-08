"use client";

import { useState } from "react";
import QRCode from "qrcode";
import { Check, CheckCircle2, Copy, QrCode } from "lucide-react";
import type { SuggestedTransferDTO, TripMemberDTO } from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { useCopyToClipboard } from "@/frontend/hooks/useCopyToClipboard";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { Badge, Button, buttonClassName, Input } from "../../ui/Primitives";
import { buildUpiPayLink } from "./upi";

export function SettleTransferRow({
  transfer,
  recipient,
  mode,
  blockedDirectSettled,
  canPay,
  isPaying,
  inlineQrKey,
  inlineQrUrl,
  onSetInlineQr,
  onMarkPaid,
}: {
  transfer: SuggestedTransferDTO;
  recipient: TripMemberDTO | undefined;
  mode: "SIMPLIFIED" | "DIRECT";
  blockedDirectSettled: boolean;
  canPay: boolean;
  isPaying: boolean;
  inlineQrKey: string | null;
  inlineQrUrl: string | null;
  onSetInlineQr: (key: string | null, url: string | null) => void;
  onMarkPaid: (tx: SuggestedTransferDTO) => Promise<void>;
}) {
  const { workspace, permissions, notify } = useTripWorkspace();
  const { busyKey, runMutation } = useTripMutation();
  const { copied, copy } = useCopyToClipboard();
  const { trip, currentMember } = workspace;

  const [customUpi, setCustomUpi] = useState("");
  const savedUpi = recipient?.upiId ?? "";
  const effectiveUpi = savedUpi || customUpi;
  const rowKey = `${mode}-${transfer.fromMemberId}-${transfer.toMemberId}-${transfer.amountMinor}`;
  const isQrOpen = inlineQrKey === rowKey;
  const canSaveRecipientUpi =
    permissions.isEffectiveAdmin || currentMember?.id === transfer.toMemberId;
  const savingUpi = busyKey === `save-upi-${transfer.toMemberId}`;

  async function handleSaveUpi() {
    const cleaned = effectiveUpi.trim();
    await runMutation({
      key: `save-upi-${transfer.toMemberId}`,
      action: () =>
        apiClient.updateMember(trip.id, transfer.toMemberId, {
          upiId: cleaned || null,
        }),
      successMessage: cleaned
        ? "Saved UPI ID for future settlements."
        : "Cleared saved UPI ID.",
      errorFallback: "Could not save UPI ID",
    });
  }

  async function handleToggleInlineQr() {
    if (isQrOpen) {
      onSetInlineQr(null, null);
      return;
    }
    const cleaned = effectiveUpi.trim();
    if (!cleaned) {
      notify("Enter or save a UPI ID first to generate a QR code.", "error");
      return;
    }
    try {
      const uri = buildUpiPayLink({
        tripName: trip.name,
        baseCurrency: trip.baseCurrency,
        recipientName: recipient?.displayName ?? "Trip Member",
        upiId: cleaned,
        amountMinor: transfer.amountMinor,
      });
      const dataUrl = await QRCode.toDataURL(uri, {
        width: 200,
        margin: 2,
        color: { dark: "#070b12", light: "#ffffff" },
      });
      onSetInlineQr(rowKey, dataUrl);
    } catch {
      notify("Failed to generate UPI QR code", "error");
    }
  }

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-slate-950"
            style={{
              backgroundColor: recipient?.avatarColor ?? "#22d3ee",
            }}
          >
            {(recipient?.displayName ?? "M").slice(0, 1).toUpperCase()}
          </span>
          <div>
            <div className="text-sm font-semibold">
              Pay {recipient?.displayName ?? "Member"}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {mode === "DIRECT"
                ? "Net owed across direct shared expenses & payments"
                : "Suggested minimized settlement transfer"}
            </div>
          </div>
        </div>

        <div className="text-lg font-bold font-mono-num text-rose-600 dark:text-rose-400">
          {formatCurrency(transfer.amountMinor, trip.baseCurrency)}
        </div>
      </div>

      {trip.baseCurrency === "INR" ? (
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--text-muted)]">
              Recipient UPI ID
            </span>
            {savedUpi ? (
              <span className="rounded-md bg-cyan-500/12 px-2 py-0.5 text-xs font-mono-num text-cyan-700 dark:text-cyan-300 border border-cyan-500/25">
                {savedUpi}
              </span>
            ) : (
              <span className="text-[11px] text-amber-600 dark:text-amber-300">
                No UPI ID saved (cash/bank OK, or enter UPI below for QR)
              </span>
            )}
          </div>

          {!savedUpi && (
            <div className="flex gap-2">
              <Input
                placeholder={`Enter ${recipient?.displayName ?? "recipient"}'s UPI ID`}
                value={customUpi}
                onChange={(e) => {
                  setCustomUpi(e.target.value);
                  if (isQrOpen) onSetInlineQr(null, null);
                }}
                className="h-8 text-xs"
              />
              {canSaveRecipientUpi && effectiveUpi.trim() && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleSaveUpi}
                  disabled={savingUpi}
                >
                  {savingUpi ? "Saving..." : "Save UPI"}
                </Button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {effectiveUpi.trim() && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      const ok = await copy(effectiveUpi.trim(), {
                        onFallback: () =>
                          notify("Could not copy UPI ID to clipboard", "error"),
                      });
                      if (ok) notify(`Copied UPI ID: ${effectiveUpi.trim()}`);
                    }}
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copied ? "Copied UPI" : "Copy UPI"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={handleToggleInlineQr}
                  >
                    <QrCode className="h-3.5 w-3.5 text-cyan-500 dark:text-cyan-400" />
                    {isQrOpen ? "Hide QR" : "UPI QR"}
                  </Button>
                </>
              )}
            </div>

            {canPay ? (
              <Button
                size="sm"
                variant="emerald"
                disabled={isPaying}
                onClick={async () => {
                  await onMarkPaid(transfer);
                  onSetInlineQr(null, null);
                }}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isPaying ? "Recording..." : "Mark Paid"}
              </Button>
            ) : blockedDirectSettled ? (
              <Badge tone="neutral">Settled via group plan</Badge>
            ) : null}
          </div>

          {isQrOpen && inlineQrUrl && effectiveUpi.trim() && (
            <div className="mt-2 flex flex-col items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
              <div className="rounded-xl bg-white p-2.5 shadow">
                <img
                  src={inlineQrUrl}
                  alt={`UPI QR for ${recipient?.displayName ?? "Recipient"}`}
                  className="h-40 w-40"
                />
              </div>
              <a
                href={buildUpiPayLink({
                  tripName: trip.name,
                  baseCurrency: trip.baseCurrency,
                  recipientName: recipient?.displayName ?? "Trip Member",
                  upiId: effectiveUpi,
                  amountMinor: transfer.amountMinor,
                })}
                className={buttonClassName("primary", "sm", "w-full")}
              >
                Open in UPI App
              </a>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-[var(--text-muted)]">
            Record settlement once paid via cash or bank transfer
          </span>
          {canPay ? (
            <Button
              size="sm"
              variant="emerald"
              disabled={isPaying}
              onClick={() => void onMarkPaid(transfer)}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {isPaying ? "Recording..." : "Mark Paid"}
            </Button>
          ) : blockedDirectSettled ? (
            <Badge tone="neutral">Settled via group plan</Badge>
          ) : null}
        </div>
      )}
    </div>
  );
}
