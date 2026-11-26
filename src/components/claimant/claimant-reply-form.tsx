"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/csrf-client";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/input";

export function ClaimantReplyForm({ token }: { token: string }) {
  const router = useRouter();
  const [answer, setAnswer] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!answer.trim() && files.length === 0) {
      setResult({ ok: false, text: "Bitte schreiben Sie eine Antwort oder wählen Sie mindestens ein Dokument." });
      return;
    }
    setSending(true);
    setResult(null);
    const form = new FormData();
    form.set("answer", answer);
    files.forEach((f) => form.append("files", f));
    const res = await apiFetch(`/api/v1/public/claimant-requests/${encodeURIComponent(token)}`, { method: "POST", body: form });
    const json = await res.json().catch(() => null);
    setSending(false);
    if (!res.ok) {
      setResult({ ok: false, text: json?.error?.message ?? "Senden fehlgeschlagen. Bitte versuchen Sie es erneut." });
      return;
    }
    const failed = (json.documents ?? []).filter((d: { ok: boolean }) => !d.ok);
    setResult({
      ok: failed.length === 0,
      text:
        failed.length === 0
          ? "Vielen Dank. Ihre Antwort ist bei uns eingegangen."
          : `Ihre Antwort ist eingegangen, aber ${failed.length} Datei(en) wurden nicht angenommen: ${failed
              .map((d: { filename: string; reason?: string }) => `${d.filename} (${d.reason})`)
              .join(", ")}`,
    });
    setAnswer("");
    setFiles([]);
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <div>
        <Label htmlFor="answer">Ihre Antwort</Label>
        <Textarea id="answer" rows={5} maxLength={5000} value={answer} onChange={(e) => setAnswer(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="files">Dokumente (optional)</Label>
        <input
          id="files"
          type="file"
          multiple
          accept="application/pdf,image/jpeg,image/png,image/heic,image/heif"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          className="mt-1 block w-full text-sm"
        />
      </div>
      {result && (
        <p role="status" className={`rounded-md p-3 text-sm ${result.ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
          {result.text}
        </p>
      )}
      <Button type="submit" disabled={sending}>{sending ? "Wird gesendet…" : "Antwort senden"}</Button>
    </form>
  );
}
