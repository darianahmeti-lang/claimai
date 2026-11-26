import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getCurrentSession, type AuthenticatedSession } from "@/security/session";
import type { Membership, Role, Tenant } from "@prisma/client";
import { MfaRequiredError, mfaRequirement, sessionMeetsMfa } from "@/server/mfa-policy";

export const ACTIVE_TENANT_COOKIE = "claimai_active_tenant";

export class UnauthorizedError extends Error {
  code = "UNAUTHORIZED" as const;
  constructor(message = "Authentication required") {
    super(message);
  }
}

export class ForbiddenError extends Error {
  code = "FORBIDDEN" as const;
  /**
   * `message` is internal: it is logged, never sent to the browser, so it
   * may name roles or say a record belongs to another tenant.
   * `publicMessage` is the German sentence the user is shown; without one
   * the API answers with a generic refusal (src/lib/api-error.ts).
   */
  constructor(
    message = "You do not have permission to perform this action",
    public readonly publicMessage?: string,
  ) {
    super(message);
  }
}

export interface TenantContext {
  session: AuthenticatedSession;
  membership: Membership;
  tenant: Tenant;
}

/**
 * Resolves the authenticated user's active tenant membership.
 *
 * SECURITY (spec §4, §89, §134): tenantId is NEVER trusted from client input.
 * It is derived here from the authenticated session + a server-verified
 * membership row. Every service/repository call downstream must be scoped
 * by tenant.tenant.id taken from this context, never from a request body.
 */
export async function requireTenantContext(): Promise<TenantContext> {
  const session = await getCurrentSession();
  if (!session) {
    // An API key only opens the endpoints that accept one; everywhere else
    // say so rather than answer "please sign in".
    if ((await headers()).get("authorization")) {
      throw new ForbiddenError(
        "Authorization header on an endpoint that requires a user session.",
        "Dieser Endpunkt ist mit einem API-Key nicht zugänglich.",
      );
    }
    throw new UnauthorizedError();
  }

  const jar = await cookies();
  const requestedTenantId = jar.get(ACTIVE_TENANT_COOKIE)?.value;

  const memberships = await prisma.membership.findMany({
    where: { userId: session.userId, status: "ACTIVE" },
    include: { tenant: true },
    orderBy: { createdAt: "asc" },
  });

  if (memberships.length === 0) {
    throw new ForbiddenError("No active tenant membership.", "Ihr Konto ist keinem aktiven Mandanten zugeordnet.");
  }

  const mfaReason = mfaRequirement({ globalRole: session.user.globalRole, memberships });
  if (mfaReason && !sessionMeetsMfa(session)) {
    throw new MfaRequiredError(!session.user.mfaEnabled, mfaReason);
  }

  const active =
    memberships.find((m) => Boolean(requestedTenantId) && m.tenantId === requestedTenantId) ?? memberships[0];

  if (active.tenant.status !== "ACTIVE") {
    throw new ForbiddenError("This tenant account is suspended.", "Dieser Mandant ist gesperrt. Bitte wenden Sie sich an den Support.");
  }

  const { tenant, ...membership } = active;
  return { session, membership, tenant };
}

export function requireRole(ctx: TenantContext, allowed: Role[]): void {
  if (!allowed.includes(ctx.membership.role)) {
    throw new ForbiddenError(`This action requires one of: ${allowed.join(", ")}`);
  }
}

export async function requireSuperAdmin(): Promise<AuthenticatedSession> {
  const session = await getCurrentSession();
  if (!session) throw new UnauthorizedError();
  if (session.user.globalRole !== "SUPER_ADMIN") throw new ForbiddenError("Super admin required.");
  const mfaReason = mfaRequirement({ globalRole: session.user.globalRole, memberships: [] });
  if (mfaReason && !sessionMeetsMfa(session)) throw new MfaRequiredError(!session.user.mfaEnabled, mfaReason);
  return session;
}

export async function listMembershipsForUser(userId: string) {
  return prisma.membership.findMany({
    where: { userId, status: "ACTIVE" },
    include: { tenant: true },
  });
}
