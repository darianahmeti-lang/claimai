import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: "ClaimAI — AI-powered Claims Operations",
  description:
    "ClaimAI strukturiert Schadenmeldungen, analysiert Unterlagen und unterstützt Claims-Teams bei der manuellen Prüfung.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de-CH" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-white text-slate-900 font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
