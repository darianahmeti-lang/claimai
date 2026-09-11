import { NextResponse } from "next/server";

/** Liveness probe (spec §49, §54) — no dependency checks, just "process is up". */
export async function GET() {
  return NextResponse.json({ status: "ok", timestamp: new Date().toISOString() });
}
