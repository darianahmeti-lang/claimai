import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

const NAV = [
  { href: "/product", label: "Produkt" },
  { href: "/pricing", label: "Preise" },
  { href: "/security", label: "Sicherheit" },
];

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        <Link href="/" className="text-lg font-bold tracking-tight text-slate-900">
          ClaimAI
        </Link>
        <nav className="hidden gap-6 md:flex">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="text-sm font-medium text-slate-600 hover:text-slate-900">
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <Link href="/login" className="text-sm font-medium text-slate-600 hover:text-slate-900">
            Anmelden
          </Link>
          <Link href="/schaden-melden" className={buttonVariants({ size: "sm" })}>
            Schaden melden
          </Link>
        </div>
      </div>
    </header>
  );
}
