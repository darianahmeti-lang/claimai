"use client";

import { useState } from "react";
import Link from "next/link";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";

/**
 * Enrolling a TOTP authenticator: QR code, confirmation code, recovery
 * codes. Enabling MFA ends every session of the account, this one included
 * (auth-service confirmMfaSetup), so the last step is signing in again —
 * this time with the code.
 */
export function MfaSetup() {
  const [setup, setSetup] = useState<{ base32Secret: string; qrCodeDataUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function begin() {
    setError(null);
    setBusy(true);
    const res = await apiFetch("/api/v1/auth/mfa/setup", { method: "POST" });
    const json = await res.json().catch(() => null);
    setBusy(false);
    if (res.ok) setSetup(json);
    else setError(json?.error?.message ?? "Die Einrichtung konnte nicht gestartet werden.");
  }

  async function confirm() {
    if (!setup) return;
    setError(null);
    setBusy(true);
    const res = await apiFetch("/api/v1/auth/mfa/setup", {
      method: "PATCH",
      body: JSON.stringify({ base32Secret: setup.base32Secret, code: code.trim() }),
    });
    const json = await res.json().catch(() => null);
    setBusy(false);
    if (res.ok) setRecoveryCodes(json.recoveryCodes);
    else setError(json?.error?.message ?? "Der Code ist ungültig.");
  }

  if (recoveryCodes) {
    return (
      <div className="space-y-3" data-testid="mfa-enabled">
        <p className="text-sm font-medium text-emerald-700">
          Zwei-Faktor-Authentifizierung ist aktiv. Bewahren Sie diese Wiederherstellungscodes sicher auf – jeder gilt
          einmal, falls Sie keinen Zugriff auf Ihre Authenticator-App haben:
        </p>
        <pre data-testid="recovery-codes" className="rounded bg-slate-50 p-3 text-xs">{recoveryCodes.join("\n")}</pre>
        <p className="text-sm text-slate-600">
          Sie wurden zur Sicherheit überall abgemeldet. Melden Sie sich jetzt mit Passwort und Code neu an.
        </p>
        <Link href="/login" className="inline-block rounded-md bg-slate-900 px-4 py-2 text-sm text-white">
          Neu anmelden
        </Link>
      </div>
    );
  }

  if (setup) {
    return (
      <div className="space-y-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qrCodeDataUrl} alt="MFA QR-Code" className="mx-auto h-40 w-40" />
        <p className="text-center text-xs text-slate-500">
          Oder manuell eingeben: <span data-testid="mfa-secret">{setup.base32Secret}</span>
        </p>
        <div>
          <Label htmlFor="code">Code aus Ihrer Authenticator-App</Label>
          <Input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button onClick={confirm} className="w-full" disabled={busy}>Bestätigen &amp; aktivieren</Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {error && <p className="text-sm text-red-600">{error}</p>}
      <Button onClick={begin} disabled={busy}>MFA einrichten</Button>
    </div>
  );
}
