import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { completePasswordReset } from "@/services/auth-service";

const schema = z.object({ token: z.string().min(10), password: z.string().min(1) });

export async function POST(req: NextRequest) {
  try {
    const input = await parseJsonBody(req, schema);
    await completePasswordReset(input.token, input.password);
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
