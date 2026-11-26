import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { featureEnabled } from "@/lib/config";
import { prisma } from "@/lib/prisma";
import { requireSuperAdmin } from "@/server/tenant-context";
import {
  PROVISIONABLE_ROLES,
  SsoConfigError,
  deleteSsoConnection,
  describeConnection,
  saveSsoConnection,
  ssoRedirectUri,
} from "@/services/sso-service";

/**
 * A tenant's identity-provider connection. Super admins only: the email
 * domains decide which addresses a provider may sign in, so a tenant admin
 * must not be able to claim one. Verify the customer owns a domain before
 * assigning it.
 */

async function tenantOr404(id: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id }, include: { ssoConnection: true } });
  if (!tenant) throw new ApiError(404, "TENANT_NOT_FOUND", "Mandant nicht gefunden.");
  return tenant;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireSuperAdmin();
    const { id } = await params;
    const tenant = await tenantOr404(id);
    return NextResponse.json({
      tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
      connection: describeConnection(tenant.ssoConnection),
      redirectUri: ssoRedirectUri(),
      featureEnabled: featureEnabled("FEATURE_SSO"),
      provisionableRoles: PROVISIONABLE_ROLES,
    });
  } catch (err) {
    return toApiResponse(err);
  }
}

const schema = z.object({
  enabled: z.boolean(),
  issuerUrl: z.string().url().max(500),
  clientId: z.string().trim().min(1).max(300),
  clientSecret: z.string().max(1000).optional(),
  emailDomains: z.array(z.string().max(253)).min(1).max(20),
  enforceSso: z.boolean(),
  autoProvision: z.boolean(),
  defaultRole: z.enum(PROVISIONABLE_ROLES as [string, ...string[]]),
});

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSuperAdmin();
    const { id } = await params;
    await tenantOr404(id);
    const input = await parseJsonBody(req, schema);
    const conn = await saveSsoConnection(
      id,
      { ...input, defaultRole: input.defaultRole as (typeof PROVISIONABLE_ROLES)[number] },
      session.userId,
    );
    return NextResponse.json({ connection: describeConnection(conn) });
  } catch (err) {
    if (err instanceof SsoConfigError) {
      return toApiResponse(new ApiError(err.code === "DOMAIN_TAKEN" ? 409 : 400, err.code, err.message));
    }
    return toApiResponse(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSuperAdmin();
    const { id } = await params;
    await tenantOr404(id);
    await deleteSsoConnection(id, session.userId);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
