"use client";

import { Button, Modal } from "../../ui/Primitives";

export function MirrorConfirmModal({
  open,
  returnIntermediateCount,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  returnIntermediateCount: number;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Replace Existing Return Stops?"
      subtitle="You already have custom return stops on this route."
    >
      <div className="space-y-4 text-xs text-[var(--text-muted)]">
        <p>
          Mirroring outbound stops will replace the {returnIntermediateCount}{" "}
          existing return stop(s) with reversed outbound stops. Any expenses
          logged at removed return stops will remain intact (untagged).
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={onConfirm}>
            {busy ? "Mirroring..." : "Replace & Mirror"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
