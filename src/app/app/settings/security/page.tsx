"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

export default function SecuritySettingsPage() {
  const [setup, setSetup] = useState<{ base32Secret: string; qrCodeDataUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  async function begin() {
    const res = await apiFetch("/api/v1/auth/mfa/setup", { method: "POST" });
    const json = await res.json();
    if (res.ok) setSetup(json);
  }

  async function confirm() {
    if (!setup) return;
    const res = await apiFetch("/api/v1/auth/mfa/setup", {
      method: "PATCH",
      body: JSON.stringify({ base32Secret: setup.base32Secret, code }),
    });
    const json = await res.json();
    if (res.ok) {
      setRecoveryCodes(json.recoveryCodes);
      toast.success("MFA aktiviert. Sie wurden von allen anderen Geräten abgemeldet.");
    } else {
      toast.error(json?.error?.message ?? "Code ungültig.");
    }
  }

  return (
    <div className="max-w-md space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Sicherheit</h1>
      <Card>
        <CardHeader>
          <CardTitle>Zwei-Faktor-Authentifizierung (TOTP)</CardTitle>
          <CardDescription>Für Administratoren in Produktion empfohlen bzw. erforderlich.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {recoveryCodes ? (
            <div>
              <p className="text-sm font-medium text-emerald-700">MFA aktiviert. Bewahren Sie diese Wiederherstellungscodes sicher auf:</p>
              <pre className="mt-2 rounded bg-slate-50 p-3 text-xs">{recoveryCodes.join("\n")}</pre>
            </div>
          ) : setup ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={setup.qrCodeDataUrl} alt="MFA QR-Code" className="mx-auto h-40 w-40" />
              <p className="text-center text-xs text-slate-500">Oder manuell: {setup.base32Secret}</p>
              <div>
                <Label htmlFor="code">Code aus Ihrer Authenticator-App</Label>
                <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
              <Button onClick={confirm} className="w-full">Bestätigen &amp; aktivieren</Button>
            </>
          ) : (
            <Button onClick={begin}>MFA einrichten</Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
