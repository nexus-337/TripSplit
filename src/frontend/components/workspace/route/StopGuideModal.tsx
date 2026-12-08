"use client";

import { MapPin } from "lucide-react";
import type { StopGuideDTO } from "@/contracts/types";
import { Modal } from "../../ui/Primitives";

export function StopGuideModal({
  guide,
  onClose,
}: {
  guide: StopGuideDTO | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={Boolean(guide)}
      onClose={onClose}
      title={`Stop Guide: ${guide?.stopName ?? ""}`}
      subtitle={
        guide?.source === "gemini"
          ? "Powered by Gemini AI (non-monetary travel highlights only)"
          : "Curated travel highlights (deterministic offline fallback)"
      }
    >
      {guide && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 p-3 text-[var(--text-primary)]">
            <div className="font-semibold text-cyan-600 dark:text-cyan-400 mb-1 flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5" />
              Arrival &amp; Transit Overview
            </div>
            <p>{guide.travelSummary}</p>
          </div>

          <div>
            <h4 className="font-semibold mb-1.5">Top Places to Visit</h4>
            <ul className="space-y-1 text-[var(--text-muted)] list-disc pl-4">
              {guide.placesToVisit.map((p, idx) => (
                <li key={`${idx}-${p}`}>{p}</li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="font-semibold mb-1.5">Local Food &amp; Specialties</h4>
            <ul className="space-y-1 text-[var(--text-muted)] list-disc pl-4">
              {guide.localFoods.map((f, idx) => (
                <li key={`${idx}-${f}`}>{f}</li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="font-semibold mb-1.5">Practical Group Tips</h4>
            <ul className="space-y-1 text-[var(--text-muted)] list-disc pl-4">
              {guide.practicalTips.map((t, idx) => (
                <li key={`${idx}-${t}`}>{t}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  );
}
