"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/csrf-client";

function VerifyEmailInner() {
  const params = useSearchParams();
  const token = params.get("token");
  const [status, setStatus] = useState<"pending" | "ok" | "error">("pending");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      return;
    }
    apiFetch("/api/v1/auth/verify-email", { method: "POST", body: JSON.stringify({ token }) })
      .then((res) => setStatus(res.ok ? "ok" : "error"))
      .catch(() => setStatus("error"));
  }, [token]);

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>E-Mail-Bestätigung</CardTitle>
      </CardHeader>
      <CardContent>
        {status === "pending" && <p className="text-sm text-slate-600">Wird geprüft…</p>}
        {status === "ok" && (
          <p className="text-sm text-emerald-700">
            Ihre E-Mail-Adresse wurde bestätigt. <Link href="/login" className="underline">Jetzt anmelden</Link>
          </p>
        )}
        {status === "error" && <p className="text-sm text-red-600">Dieser Link ist ungültig oder abgelaufen.</p>}
      </CardContent>
    </Card>
  );
}

export default function VerifyEmailPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Suspense>
        <VerifyEmailInner />
      </Suspense>
    </main>
  );
}
