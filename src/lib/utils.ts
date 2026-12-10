import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatChf(amountCents: number | null | undefined): string {
  if (amountCents == null) return "—";
  return new Intl.NumberFormat("de-CH", { style: "currency", currency: "CHF" }).format(amountCents / 100);
}

export function formatDate(date: string | Date): string {
  return new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(date));
}

/** A calendar date without time, e.g. an incident date stored as midnight UTC. */
export function formatDay(date: string | Date): string {
  return new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(date));
}
