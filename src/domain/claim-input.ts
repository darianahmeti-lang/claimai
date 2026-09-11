import { z } from "zod";

/**
 * Shared claim submission schema — pure Zod, no server-only imports, so it
 * can be safely used from both the client (form validation) and the server
 * (API validation) without bundling Node-only dependencies into the
 * browser.
 */
export const CLAIM_TYPES = [
  "Fahrzeug",
  "Haftpflicht",
  "Hausrat",
  "Gebäude",
  "Reise",
  "Gesundheit",
  "Sonstiges",
] as const;

export const createClaimSchema = z.object({
  firstName: z.string().min(1, "Vorname ist erforderlich.").max(100),
  lastName: z.string().min(1, "Nachname ist erforderlich.").max(100),
  email: z.string().email("Ungültige E-Mail-Adresse."),
  phone: z.string().max(40).optional(),
  addressLine: z.string().max(200).optional(),
  city: z.string().max(100).optional(),
  postalCode: z.string().max(20).optional(),
  country: z.string().max(100).optional(),
  policyNumber: z.string().max(100).optional(),
  claimType: z.string().min(1, "Schadentyp ist erforderlich.").max(100),
  incidentDate: z.string().min(1, "Datum ist erforderlich."),
  incidentTime: z.string().max(20).optional(),
  location: z.string().max(300).optional(),
  amountCents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  currency: z.string().length(3).optional(),
  description: z.string().min(10, "Bitte beschreiben Sie den Schaden (mind. 10 Zeichen).").max(10_000),
  privacyNoticeVersion: z.string().optional(),
  idempotencyKey: z.string().uuid().optional(),
});

export type CreateClaimInput = z.infer<typeof createClaimSchema>;
