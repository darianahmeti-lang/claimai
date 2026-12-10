"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";

export interface FindingReviewView {
  findingIndex: number;
  decision: "CONFIRMED" | "DISMISSED";
  reason: string | null;
  reviewerName: string | null;
}

export type ReviewFinding = (findingIndex: number, decision: "CONFIRMED" | "DISMISSED", reason?: string) => Promise<boolean>;

/**
 * The handler's verdict on one finding: confirmed, or dismissed with a reason.
 * Read-only without `onReview` (auditors, viewers, or no completed run).
 */
export function FindingReviewControl({ index, review, onReview }: { index: number; review?: FindingReviewView; onReview?: ReviewFinding }) {
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(decision: "CONFIRMED" | "DISMISSED") {
    if (!onReview) return;
    setBusy(true);
    const ok = await onReview(index, decision, decision === "DISMISSED" ? reason.trim() : undefined);
    setBusy(false);
    if (ok) {
      setDismissing(false);
      setReason("");
    }
  }

  const status = review ? (
    <p className={`text-xs ${review.decision === "CONFIRMED" ? "text-emerald-800" : "text-slate-600"}`} data-testid={`finding-review-${index}`}>
      {review.decision === "CONFIRMED" ? "Bestätigt" : "Verworfen"}
      {review.reviewerName ? ` von ${review.reviewerName}` : ""}
      {review.reason ? ` – «${review.reason}»` : ""}
    </p>
  ) : null;
  if (!onReview) return status;

  if (dismissing) {
    const id = `dismiss-reason-${index}`;
    return (
      <div className="mt-2 space-y-1">
        <label htmlFor={id} className="block text-xs font-medium text-slate-700">
          Warum trifft der Befund nicht zu?
        </label>
        <Textarea id={id} rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        <div className="flex gap-2">
          <Button size="sm" onClick={() => send("DISMISSED")} disabled={busy || !reason.trim()}>
            Verwerfen speichern
          </Button>
          <Button size="sm" variant="outline" onClick={() => setDismissing(false)}>
            Abbrechen
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {status}
      {review?.decision !== "CONFIRMED" && (
        <Button size="sm" variant="outline" onClick={() => send("CONFIRMED")} disabled={busy} aria-label={`Befund ${index + 1} bestätigen`}>
          <Check className="h-3.5 w-3.5" /> Bestätigen
        </Button>
      )}
      {review?.decision !== "DISMISSED" && (
        <Button size="sm" variant="outline" onClick={() => setDismissing(true)} disabled={busy} aria-label={`Befund ${index + 1} verwerfen`}>
          <X className="h-3.5 w-3.5" /> Verwerfen
        </Button>
      )}
    </div>
  );
}
