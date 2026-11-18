import type { z } from "zod";
import type { NextRequest } from "next/server";
import { ApiError } from "@/lib/api-error";

export async function parseJsonBody<T>(req: NextRequest, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Die Anfrage enthält kein gültiges JSON.");
  }
  return schema.parse(raw);
}
