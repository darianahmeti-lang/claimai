import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { verifyEmail } from "@/services/auth-service";

const schema = z.object({ token: z.string().min(10) });

export async function POST(req: NextRequest) {
  try {
    const input = await parseJsonBody(req, schema);
    await verifyEmail(input.token);
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
