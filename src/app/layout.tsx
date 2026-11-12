import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: "ClaimAI — AI-powered Claims Operations",
  description:
    "ClaimAI strukturiert Schadenmeldungen, analysiert Unterlagen und unterstützt Claims-Teams bei der manuellen Prüfung.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The CSP (src/middleware.ts) admits scripts only by a per-request nonce
  // under 'strict-dynamic'. A page prerendered at build time has no request
  // and so no nonce on its script tags: in a production build the browser
  // blocked every script on those pages, and /login among them never
  // hydrated — submitting it just reloaded the page. Waiting for the request
  // here makes every route render at request time, which Next.js requires
  // for nonce-based CSP. The cost is static prerendering; loosening the CSP
  // instead would give up the protection the nonce is there for.
  //
  // Not visible under `next dev`, which renders every page per request.
  await connection();

  return (
    <html lang="de-CH" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-white text-slate-900 font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
