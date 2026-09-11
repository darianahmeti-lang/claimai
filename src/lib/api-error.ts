import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { UnauthorizedError, ForbiddenError } from "@/server/tenant-context";
import { ProductionGateClosedError } from "@/security/production-gate";
import { logger } from "@/lib/logger";
import crypto from "node:crypto";

/**
 * Standard API error envelope (spec §94). Never leaks stack traces, DB
 * errors, file paths or secrets to the client (spec §93).
 */
export interface ApiErrorBody {
  error: { code: string; message: string; requestId: string; details?: unknown };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function requestId(): string {
  return crypto.randomUUID();
}

export function toApiResponse(err: unknown, reqId: string = requestId()): NextResponse<ApiErrorBody> {
  if (err instanceof ApiError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, requestId: reqId, details: err.details } },
      { status: err.status },
    );
  }
  if (err instanceof UnauthorizedError) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: err.message, requestId: reqId } },
      { status: 401 },
    );
  }
  if (err instanceof ForbiddenError) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: err.message, requestId: reqId } },
      { status: 403 },
    );
  }
  if (err instanceof ProductionGateClosedError) {
    return NextResponse.json(
      { error: { code: "PRODUCTION_GATE_CLOSED", message: err.message, requestId: reqId } },
      { status: 403 },
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Die übermittelten Daten sind ungültig.",
          requestId: reqId,
          details: err.flatten(),
        },
      },
      { status: 400 },
    );
  }

  logger.error("Unhandled API error", {
    requestId: reqId,
    message: err instanceof Error ? err.message : String(err),
  });

  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Ein interner Fehler ist aufgetreten.", requestId: reqId } },
    { status: 500 },
  );
}
