import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { config } from "@/lib/config";
import type { Prisma, PrismaClient } from "@prisma/client";

/** Six-digit number space of CL-YYYY-XXXXXX. */
const SPACE = 1_000_000;
const HALF_BITS = 10; // 2 × 10 bits = 1'048'576 ≥ SPACE
const HALF_MASK = (1 << HALF_BITS) - 1;

let roundKey: Buffer | null = null;
function key(): Buffer {
  roundKey ??= crypto.createHmac("sha256", config.SESSION_SECRET).update("claimai:claim-number:v1").digest();
  return roundKey;
}

function round(r: number, i: number, year: number): number {
  return crypto.createHmac("sha256", key()).update(`${year}:${i}:${r}`).digest().readUInt16BE(0) & HALF_MASK;
}

/**
 * A keyed permutation of 0…999'999 (four Feistel rounds over 20 bits, walked
 * until the result lies in the six-digit space). Distinct inputs give
 * distinct outputs, so numbers stay unique; the order is hidden. Keyed per
 * year, so the n-th claim of two years gets different digits. The key is
 * derived from SESSION_SECRET: rotating it changes the permutation (numbers
 * already taken are skipped below), so all instances must switch together.
 */
export function permuteSequence(seq: number, year = new Date().getUTCFullYear()): number {
  let x = seq;
  do {
    let left = x >>> HALF_BITS;
    let right = x & HALF_MASK;
    for (let i = 0; i < 4; i++) [left, right] = [right, left ^ round(right, i, year)];
    x = (left << HALF_BITS) | right;
  } while (x >= SPACE);
  return x;
}

/**
 * Generates the next globally-unique claim number in the format
 * CL-YYYY-XXXXXX (spec §145). The per-year counter (atomic UPSERT + increment
 * inside the caller's transaction) guarantees a fresh sequence value; the
 * number shown is that value under a keyed permutation. A plain counter is
 * shared by all tenants, so the gaps between one insurer's numbers would
 * reveal how many claims the others received. A number already taken (e.g.
 * from the plain counter used before) is skipped; the unique constraint on
 * Claim.claimNumber stays the final backstop.
 */
export async function nextClaimNumber(tx: Prisma.TransactionClient | PrismaClient = prisma): Promise<string> {
  const year = new Date().getUTCFullYear();
  for (;;) {
    const counter = await tx.$queryRaw<{ counter: number }[]>`
      INSERT INTO "ClaimNumberCounter" ("year", "counter")
      VALUES (${year}, 1)
      ON CONFLICT ("year") DO UPDATE SET "counter" = "ClaimNumberCounter"."counter" + 1
      RETURNING "counter"
    `;
    const seq = counter[0].counter;
    // Beyond the six-digit space the plain sequence (seven digits) cannot collide with permuted numbers.
    const value = seq < SPACE ? permuteSequence(seq, year) : seq;
    const number = `CL-${year}-${String(value).padStart(6, "0")}`;
    // Deliberately across tenants: claim numbers are unique platform-wide.
    // Only existence is read, no data of the claim.
    if (!(await tx.claim.findUnique({ where: { claimNumber: number }, select: { id: true } }))) return number;
  }
}
