import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Generates the next globally-unique claim number in the format
 * CL-YYYY-XXXXXX (spec §145). Uses a per-year counter row with an atomic
 * UPSERT + increment inside the caller's transaction so concurrent
 * submissions never collide, and relies on the DB unique constraint on
 * Claim.claimNumber as a final backstop.
 */
export async function nextClaimNumber(
  tx: Prisma.TransactionClient | PrismaClient = prisma,
): Promise<string> {
  const year = new Date().getUTCFullYear();

  const counter = await tx.$queryRaw<{ counter: number }[]>`
    INSERT INTO "ClaimNumberCounter" ("year", "counter")
    VALUES (${year}, 1)
    ON CONFLICT ("year") DO UPDATE SET "counter" = "ClaimNumberCounter"."counter" + 1
    RETURNING "counter"
  `;

  const seq = counter[0].counter;
  return `CL-${year}-${String(seq).padStart(6, "0")}`;
}
