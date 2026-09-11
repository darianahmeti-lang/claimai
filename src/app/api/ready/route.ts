import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import Redis from "ioredis";
import { config } from "@/lib/config";

/** Readiness probe (spec §49): verifies the app can actually reach its dependencies. */
export async function GET() {
  const checks: Record<string, boolean> = {};

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = true;
  } catch {
    checks.database = false;
  }

  try {
    const redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 2000 });
    await redis.connect();
    await redis.ping();
    await redis.quit();
    checks.redis = true;
  } catch {
    checks.redis = false;
  }

  const ready = Object.values(checks).every(Boolean);
  return NextResponse.json({ ready, checks }, { status: ready ? 200 : 503 });
}
