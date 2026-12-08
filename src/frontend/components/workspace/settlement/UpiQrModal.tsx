"use client";

import { useState } from "react";
import QRCode from "qrcode";
import type {
  SuggestedTransferDTO,
  SupportedCurrency,
  TripMemberDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { Button, buttonClassName, Input, Modal } from "../../ui/Primitives";
import { buildUpiPayLink } from "./upi";

export interface UpiQrModalState {
  transfer: SuggestedTransferDTO;
  initialUpiId: string;
  initialQrDataUrl: string | null;
}

function UpiQrModalBody({
  state,
  tripName,
  baseCurrency,
  recipientName,
}: {
  state: UpiQrModalState;
  tripName: string;
  baseCurrency: SupportedCurrency;
  recipientName: string;
}) {
  const [upiId, setUpiId] = useState(state.initialUpiId);
  const [dataUrl, setDataUrl] = useState<string | null>(
    state.initialQrDataUrl,
  );

  async function handleGenerate() {
    const uri = buildUpiPayLink({
      tripName,
      baseCurrency,
      recipientName,
      upiId,
      amountMinor: state.transfer.amountMinor,
    });
    try {
      const nextUrl = await QRCode.toDataURL(uri, {
        width: 240,
        margin: 2,
        color: { dark: "#0f172a", light: "#ffffff" },
      });
      setDataUrl(nextUrl);
    } catch {
      setDataUrl(null);
    }
  }

  const upiUri = upiId.trim()
    ? buildUpiPayLink({
        tripName,
        baseCurrency,
        recipientName,
        upiId,
        amountMinor: state.transfer.amountMinor,
      })
    : null;

  return (
    <div className="space-y-4 text-center">
      <div className="text-left">
        <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
          Recipient UPI ID
        </label>
        <div className="flex gap-2">
          <Input
            placeholder="e.g. aman@okicici"
            value={upiId}
            onChange={(e) => {
              setUpiId(e.target.value);
              setDataUrl(null);
            }}
          />
          <Button size="sm" variant="secondary" onClick={handleGenerate}>
            Generate
          </Button>
        </div>
      </div>

      {dataUrl ? (
        <div className="flex flex-col items-center gap-3">
          <div className="rounded-2xl bg-white p-3 shadow-md">
            <img
              src={dataUrl}
              alt="UPI Payment QR Code"
              className="h-48 w-48"
            />
          </div>
          {upiUri && (
            <a href={upiUri} className={buttonClassName("emerald", "md", "w-full")}>
              Open in UPI App
            </a>
          )}
        </div>
      ) : (
        <p className="text-xs text-[var(--text-muted)] py-4">
          Enter the recipient&apos;s UPI ID above and click Generate to create a
          scannable QR code.
        </p>
      )}
    </div>
  );
}

export function UpiQrModal({
  state,
  tripName,
  baseCurrency,
  memberMap,
  onClose,
}: {
  state: UpiQrModalState | null;
  tripName: string;
  baseCurrency: SupportedCurrency;
  memberMap: Map<string, TripMemberDTO>;
  onClose: () => void;
}) {
  const fromName = state
    ? memberMap.get(state.transfer.fromMemberId)?.displayName
    : undefined;
  const toName = state
    ? (memberMap.get(state.transfer.toMemberId)?.displayName ?? "Trip Member")
    : "Trip Member";

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      title="UPI Settlement Pay & QR"
      subtitle={
        state
          ? `${fromName} → ${toName} (${formatCurrency(state.transfer.amountMinor, baseCurrency)})`
          : undefined
      }
      maxWidth="max-w-sm"
    >
      {state && (
        <UpiQrModalBody
          key={`${state.transfer.fromMemberId}-${state.transfer.toMemberId}-${state.transfer.amountMinor}`}
          state={state}
          tripName={tripName}
          baseCurrency={baseCurrency}
          recipientName={toName}
        />
      )}
    </Modal>
  );
}
