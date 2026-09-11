"use client";

import { useState } from "react";
import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/csrf-client";
import { toast } from "sonner";

export default function ContactPage() {
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    const form = new FormData(e.currentTarget);
    try {
      const res = await apiFetch("/api/v1/contact", {
        method: "POST",
        body: JSON.stringify({
          name: form.get("name"),
          email: form.get("email"),
          company: form.get("company"),
          message: form.get("message"),
          website: form.get("website") ?? "",
        }),
      });
      if (!res.ok) throw new Error("failed");
      setSent(true);
    } catch {
      toast.error("Nachricht konnte nicht gesendet werden. Bitte versuchen Sie es später erneut.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <section className="mx-auto max-w-xl px-4 py-16">
          <h1 className="text-3xl font-bold text-slate-900">Demo anfragen</h1>
          <p className="mt-2 text-slate-600">Erzählen Sie uns kurz von Ihrem Team — wir melden uns zeitnah.</p>
          <Card className="mt-8">
            <CardHeader>
              <CardTitle>Kontaktformular</CardTitle>
            </CardHeader>
            <CardContent>
              {sent ? (
                <p className="text-sm text-emerald-700">Danke! Wir haben Ihre Nachricht erhalten und melden uns bald.</p>
              ) : (
                <form className="space-y-4" onSubmit={onSubmit}>
                  <input type="text" name="website" className="hidden" tabIndex={-1} autoComplete="off" />
                  <div>
                    <Label htmlFor="name">Name</Label>
                    <Input id="name" name="name" required />
                  </div>
                  <div>
                    <Label htmlFor="email">E-Mail</Label>
                    <Input id="email" name="email" type="email" required />
                  </div>
                  <div>
                    <Label htmlFor="company">Unternehmen</Label>
                    <Input id="company" name="company" />
                  </div>
                  <div>
                    <Label htmlFor="message">Nachricht</Label>
                    <Textarea id="message" name="message" required rows={5} />
                  </div>
                  <Button type="submit" disabled={loading} className="w-full">
                    {loading ? "Wird gesendet…" : "Nachricht senden"}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
