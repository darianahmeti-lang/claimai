"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { createClaimSchema, CLAIM_TYPES } from "@/domain/claim-input";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { FileDropzone } from "@/components/claim-wizard/file-dropzone";
import { TurnstileWidget } from "@/components/claim-wizard/turnstile-widget";
import { CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { formatChf } from "@/lib/utils";
import { apiFetch } from "@/lib/csrf-client";

const wizardSchema = createClaimSchema.extend({ confirmedAccurate: z.literal(true, { error: "Bitte bestätigen Sie die Richtigkeit der Angaben." }) });
type WizardInput = z.infer<typeof wizardSchema>;

const STEPS = ["Personendaten", "Schaden", "Dokumente", "Prüfen"] as const;

export function ClaimWizard({ tenantSlug, turnstileSiteKey }: { tenantSlug: string; turnstileSiteKey?: string }) {
  const [step, setStep] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [result, setResult] = useState<{ claimNumber: string; claimId: string; status: string } | null>(null);

  const {
    register,
    handleSubmit,
    trigger,
    watch,
    formState: { errors },
  } = useForm<WizardInput>({
    resolver: zodResolver(wizardSchema),
    defaultValues: { currency: "CHF", privacyNoticeVersion: "v1" },
  });

  const values = watch();

  const STEP_FIELDS: (keyof WizardInput)[][] = [
    ["firstName", "lastName", "email", "phone"],
    ["claimType", "incidentDate", "location", "amountCents", "description"],
    [],
    ["confirmedAccurate"],
  ];

  async function next() {
    const valid = await trigger(STEP_FIELDS[step]);
    if (valid) setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }
  function back() {
    setStep((s) => Math.max(s - 1, 0));
  }

  async function onSubmit(data: WizardInput) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const formData = new FormData();
      formData.set(
        "payload",
        JSON.stringify({ ...data, tenantSlug, idempotencyKey: crypto.randomUUID(), turnstileToken: turnstileToken ?? undefined }),
      );
      for (const file of files) formData.append("files", file);

      const res = await apiFetch("/api/v1/public/claims", { method: "POST", body: formData });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Die Meldung konnte nicht gesendet werden.");

      setResult({ claimNumber: json.claimNumber, claimId: json.claimId, status: json.status });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Unbekannter Fehler.");
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    return (
      <Card className="mx-auto max-w-xl">
        <CardContent className="py-10 text-center">
          <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-600" />
          <h2 className="text-xl font-bold text-slate-900">Schadenmeldung erhalten</h2>
          <p className="mt-2 text-slate-600">Ihre Schadennummer:</p>
          <p className="mt-1 text-2xl font-mono font-bold text-slate-900">{result.claimNumber}</p>
          <dl className="mx-auto mt-6 max-w-xs space-y-2 text-left text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Status</dt><dd className="font-medium">{result.status}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Nächster Schritt</dt><dd className="font-medium">Prüfung durch unser Team</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Kontakt</dt><dd className="font-medium">Per E-Mail an Sie</dd></div>
          </dl>
          <p className="mt-6 text-sm text-slate-500">
            Wir haben Ihre Angaben gespeichert und eine interne Benachrichtigung ausgelöst. Eine automatisierte
            AI-Vorprüfung strukturiert die Angaben — die endgültige Entscheidung trifft ein Mitarbeiter.
          </p>
          <Link href="/" className="mt-6 inline-block text-sm font-medium underline">Zurück zur Startseite</Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <ol className="mb-8 flex items-center justify-between">
        {STEPS.map((label, idx) => (
          <li key={label} className="flex flex-1 items-center">
            <div className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${idx <= step ? "bg-slate-900 text-white" : "bg-slate-200 text-slate-500"}`}>
              {idx + 1}
            </div>
            <span className={`ml-2 hidden text-sm sm:block ${idx === step ? "font-semibold text-slate-900" : "text-slate-500"}`}>{label}</span>
            {idx < STEPS.length - 1 && <div className="mx-3 h-px flex-1 bg-slate-200" />}
          </li>
        ))}
      </ol>

      <form onSubmit={handleSubmit(onSubmit)}>
        {step === 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Ihre Kontaktdaten</CardTitle>
              <CardDescription>Damit wir Sie zu Ihrem Schaden erreichen können.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="firstName">Vorname *</Label>
                <Input id="firstName" {...register("firstName")} />
                {errors.firstName && <p className="mt-1 text-xs text-red-600">{errors.firstName.message}</p>}
              </div>
              <div>
                <Label htmlFor="lastName">Nachname *</Label>
                <Input id="lastName" {...register("lastName")} />
                {errors.lastName && <p className="mt-1 text-xs text-red-600">{errors.lastName.message}</p>}
              </div>
              <div>
                <Label htmlFor="email">E-Mail *</Label>
                <Input id="email" type="email" {...register("email")} />
                {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>}
              </div>
              <div>
                <Label htmlFor="phone">Telefon</Label>
                <Input id="phone" {...register("phone")} />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="policyNumber">Policennummer (optional)</Label>
                <Input id="policyNumber" {...register("policyNumber")} />
              </div>
            </CardContent>
          </Card>
        )}

        {step === 1 && (
          <Card>
            <CardHeader>
              <CardTitle>Angaben zum Schaden</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="claimType">Schadentyp *</Label>
                <Select id="claimType" {...register("claimType")}>
                  <option value="">Bitte wählen…</option>
                  {CLAIM_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </Select>
                {errors.claimType && <p className="mt-1 text-xs text-red-600">{errors.claimType.message}</p>}
              </div>
              <div>
                <Label htmlFor="incidentDate">Datum des Schadens *</Label>
                <Input id="incidentDate" type="date" {...register("incidentDate")} />
                {errors.incidentDate && <p className="mt-1 text-xs text-red-600">{errors.incidentDate.message}</p>}
              </div>
              <div>
                <Label htmlFor="incidentTime">Uhrzeit (optional)</Label>
                <Input id="incidentTime" type="time" {...register("incidentTime")} />
              </div>
              <div>
                <Label htmlFor="location">Ort</Label>
                <Input id="location" {...register("location")} />
              </div>
              <div>
                <Label htmlFor="amountCents">Geschätzte Schadensumme (CHF)</Label>
                <Input
                  id="amountCents"
                  type="number"
                  min={0}
                  step="0.05"
                  {...register("amountCents", {
                    setValueAs: (v) => (v === "" || v === null || v === undefined ? null : Math.round(Number(v) * 100)),
                  })}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="description">Beschreibung *</Label>
                <Textarea id="description" rows={5} {...register("description")} placeholder="Was ist passiert?" />
                {errors.description && <p className="mt-1 text-xs text-red-600">{errors.description.message}</p>}
              </div>
            </CardContent>
          </Card>
        )}

        {step === 2 && (
          <Card>
            <CardHeader>
              <CardTitle>Dokumente</CardTitle>
              <CardDescription>Fotos, Rechnungen oder Berichte, die den Schaden belegen (optional, aber empfohlen).</CardDescription>
            </CardHeader>
            <CardContent>
              <FileDropzone files={files} onChange={setFiles} />
            </CardContent>
          </Card>
        )}

        {step === 3 && (
          <Card>
            <CardHeader>
              <CardTitle>Angaben prüfen</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <Row label="Name" value={`${values.firstName} ${values.lastName}`} />
                <Row label="E-Mail" value={values.email} />
                <Row label="Telefon" value={values.phone || "—"} />
                <Row label="Schadentyp" value={values.claimType} />
                <Row label="Datum" value={values.incidentDate} />
                <Row label="Ort" value={values.location || "—"} />
                <Row label="Summe" value={values.amountCents ? formatChf(values.amountCents) : "—"} />
                <Row label="Dokumente" value={String(files.length)} />
              </dl>
              <p className="mt-4 whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-sm text-slate-700">{values.description}</p>

              <label className="mt-6 flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" {...register("confirmedAccurate")} />
                <span>Ich bestätige, dass die Angaben nach bestem Wissen korrekt sind. Ich habe die <Link href="/privacy" className="underline">Datenschutzerklärung</Link> zur Kenntnis genommen.</span>
              </label>
              {errors.confirmedAccurate && <p className="mt-1 text-xs text-red-600">{errors.confirmedAccurate.message}</p>}

              {turnstileSiteKey && <TurnstileWidget siteKey={turnstileSiteKey} onToken={setTurnstileToken} />}

              <p className="mt-4 text-xs text-slate-500">
                AI-Unterstützung wird verwendet, um Ihre Angaben zu strukturieren und die Bearbeitung vorzubereiten.
                Die endgültige Entscheidung trifft immer ein Mitarbeiter.
              </p>

              {submitError && <p className="mt-4 text-sm text-red-600">{submitError}</p>}
            </CardContent>
          </Card>
        )}

        <div className="mt-6 flex justify-between">
          <Button type="button" variant="outline" onClick={back} disabled={step === 0}>
            <ChevronLeft className="h-4 w-4" /> Zurück
          </Button>
          {step < STEPS.length - 1 ? (
            <Button type="button" onClick={next}>
              Weiter <ChevronRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button type="submit" disabled={submitting || (Boolean(turnstileSiteKey) && !turnstileToken)}>
              {submitting ? "Wird gesendet…" : "Schaden melden"}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between border-b border-slate-100 pb-1">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-medium text-slate-900">{value}</dd>
    </div>
  );
}
