import * as oidc from "openid-client";
import { maskEmail } from "@/lib/privacy";
import type { Role, TenantSsoConnection } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { config, featureEnabled, isProduction } from "@/lib/config";
import { logger } from "@/lib/logger";
import { sealSecret, openSecret } from "@/security/secret-box";
import { assertSafeOutboundUrl } from "@/security/ssrf-guard";
import { hashPassword, generateSecureToken } from "@/security/password";
import { recordAuditLog } from "@/services/audit-service";
import type { SsoErrorCode } from "@/lib/sso-messages";

/**
 * Single sign-on through a tenant's own identity provider (OpenID Connect,
 * authorization code flow with PKCE, state and nonce).
 *
 * The rule everything here rests on: a tenant's provider may only sign in
 * addresses in the email domains a super admin assigned to it. Without that
 * check a tenant's provider could assert any address at all — another
 * tenant's users, or a super admin — and be believed. Super admin accounts
 * are refused outright and keep password + MFA.
 */

export class SsoError extends Error {
  constructor(
    public readonly code: SsoErrorCode,
    internal: string,
  ) {
    super(internal);
  }
}

export const SSO_STATE_COOKIE = "claimai_sso";
const STATE_TTL_MS = 10 * 60 * 1000;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Roles a provider may grant on first sign-in. Administration is never handed out automatically. */
export const PROVISIONABLE_ROLES: readonly Role[] = ["VIEWER", "AUDITOR", "CLAIMS_AGENT", "MANAGER"];

export function ssoRedirectUri(): string {
  return new URL("/api/v1/auth/sso/callback", config.APP_URL).toString();
}

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();
}

// --- Outbound requests to the provider ---------------------------------------

/**
 * Every URL the client fetches — the issuer's discovery document, and the
 * token and key endpoints that document names — goes through this check,
 * because all of them are chosen by whoever configured the provider. In
 * production only https to public addresses is allowed. Elsewhere a
 * provider on this machine is allowed too, for local development and tests.
 */
export async function assertSafeProviderUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (!isProduction && LOOPBACK_HOSTS.has(url.hostname)) return url;
  if (isProduction && url.protocol !== "https:") throw new Error("Identity provider URLs must use https.");
  return assertSafeOutboundUrl(raw);
}

const guardedFetch: oidc.CustomFetch = async (url, options) => {
  await assertSafeProviderUrl(url);
  return fetch(url, options as RequestInit);
};

async function providerConfig(conn: TenantSsoConnection): Promise<oidc.Configuration> {
  const secret = openSecret("sso-client-secret", conn.clientSecretEncrypted);
  if (secret === null) {
    // SESSION_SECRET was rotated, or the row was edited by hand.
    throw new SsoError("PROVIDER_ERROR", `Client secret of SSO connection ${conn.id} cannot be decrypted.`);
  }
  await assertSafeProviderUrl(conn.issuerUrl);
  return oidc.discovery(new URL(conn.issuerUrl), conn.clientId, undefined, oidc.ClientSecretPost(secret), {
    [oidc.customFetch]: guardedFetch,
    timeout: 10,
    execute: isProduction ? [] : [oidc.allowInsecureRequests],
  });
}

/** Fetches the provider's discovery document with the given settings; throws if it cannot be used. */
export async function verifyProviderReachable(issuerUrl: string, clientId: string, clientSecret: string): Promise<void> {
  await assertSafeProviderUrl(issuerUrl);
  await oidc.discovery(new URL(issuerUrl), clientId, undefined, oidc.ClientSecretPost(clientSecret), {
    [oidc.customFetch]: guardedFetch,
    timeout: 10,
    execute: isProduction ? [] : [oidc.allowInsecureRequests],
  });
}

// --- Finding the connection --------------------------------------------------

export async function findConnectionForEmail(email: string) {
  const domain = emailDomain(email);
  if (!domain) return null;
  return prisma.tenantSsoConnection.findFirst({
    where: { enabled: true, emailDomains: { has: domain }, tenant: { status: "ACTIVE" } },
  });
}

/**
 * True when password login must be refused for this address because its
 * domain signs in through an enforced SSO connection. Super admins are
 * exempt: they never sign in through a tenant's provider.
 */
export async function passwordLoginBlockedBySso(email: string): Promise<boolean> {
  if (!featureEnabled("FEATURE_SSO")) return false;
  const conn = await findConnectionForEmail(email);
  if (!conn?.enforceSso) return false;
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, select: { globalRole: true } });
  return user?.globalRole !== "SUPER_ADMIN";
}

// --- The login itself --------------------------------------------------------

interface SsoState {
  connectionId: string;
  state: string;
  nonce: string;
  codeVerifier: string;
  expiresAt: number;
}

export async function startSsoLogin(email: string): Promise<{ authorizationUrl: URL; stateCookie: string }> {
  if (!featureEnabled("FEATURE_SSO")) throw new SsoError("SSO_DISABLED", "FEATURE_SSO is off.");
  const conn = await findConnectionForEmail(email);
  if (!conn) throw new SsoError("NOT_CONFIGURED", `No enabled SSO connection for domain ${emailDomain(email)}.`);

  let cfg: oidc.Configuration;
  try {
    cfg = await providerConfig(conn);
  } catch (err) {
    if (err instanceof SsoError) throw err;
    throw new SsoError("PROVIDER_ERROR", `Discovery failed for SSO connection ${conn.id}: ${String(err)}`);
  }

  const state: SsoState = {
    connectionId: conn.id,
    state: oidc.randomState(),
    nonce: oidc.randomNonce(),
    codeVerifier: oidc.randomPKCECodeVerifier(),
    expiresAt: Date.now() + STATE_TTL_MS,
  };
  const authorizationUrl = oidc.buildAuthorizationUrl(cfg, {
    redirect_uri: ssoRedirectUri(),
    scope: "openid email profile",
    response_type: "code",
    code_challenge: await oidc.calculatePKCECodeChallenge(state.codeVerifier),
    code_challenge_method: "S256",
    state: state.state,
    nonce: state.nonce,
    login_hint: email,
  });

  return { authorizationUrl, stateCookie: sealSecret("sso-state", JSON.stringify(state)) };
}

function readState(cookie: string | undefined): SsoState | null {
  if (!cookie) return null;
  const json = openSecret("sso-state", cookie);
  if (!json) return null;
  try {
    const s = JSON.parse(json) as SsoState;
    return s.expiresAt > Date.now() ? s : null;
  } catch {
    return null;
  }
}

export interface IdentityClaims {
  sub: string;
  email?: unknown;
  email_verified?: unknown;
  preferred_username?: unknown;
  given_name?: unknown;
  family_name?: unknown;
}

/**
 * Exchanges the authorization code and validates the ID token (signature,
 * issuer, audience, expiry, nonce — done by openid-client), then resolves
 * the person. `query` is the callback's query string as received.
 */
export async function finishSsoLogin(
  query: URLSearchParams,
  stateCookie: string | undefined,
  ip: string | null,
): Promise<{ userId: string; tenantId: string }> {
  if (!featureEnabled("FEATURE_SSO")) throw new SsoError("SSO_DISABLED", "FEATURE_SSO is off.");
  const state = readState(stateCookie);
  if (!state) throw new SsoError("STATE_INVALID", "SSO state cookie missing, tampered with or expired.");

  const conn = await prisma.tenantSsoConnection.findFirst({
    where: { id: state.connectionId, enabled: true, tenant: { status: "ACTIVE" } },
  });
  if (!conn) throw new SsoError("NOT_CONFIGURED", `SSO connection ${state.connectionId} is gone or disabled.`);

  let claims: IdentityClaims | undefined;
  try {
    const cfg = await providerConfig(conn);
    // Built from the configured redirect URI rather than the request URL, so
    // a proxy in front of the app cannot make the two differ.
    const callbackUrl = new URL(ssoRedirectUri());
    callbackUrl.search = query.toString();
    const tokens = await oidc.authorizationCodeGrant(cfg, callbackUrl, {
      pkceCodeVerifier: state.codeVerifier,
      expectedState: state.state,
      expectedNonce: state.nonce,
      idTokenExpected: true,
    });
    claims = tokens.claims();
  } catch (err) {
    await recordSsoFailure(conn, "PROVIDER_ERROR", String(err), ip);
    if (err instanceof SsoError) throw err;
    throw new SsoError("PROVIDER_ERROR", `Code exchange failed for SSO connection ${conn.id}: ${String(err)}`);
  }
  if (!claims) throw new SsoError("PROVIDER_ERROR", "No ID token claims.");

  try {
    const result = await resolveSsoUser(conn, claims);
    await recordAuditLog({
      tenantId: conn.tenantId,
      actorUserId: result.userId,
      action: "USER_LOGIN",
      ip,
      metadata: { method: "sso", connectionId: conn.id },
    });
    return result;
  } catch (err) {
    if (err instanceof SsoError) await recordSsoFailure(conn, err.code, err.message, ip);
    throw err;
  }
}

async function recordSsoFailure(conn: TenantSsoConnection, code: string, detail: string, ip: string | null) {
  logger.warn("SSO login refused", { connectionId: conn.id, code, detail: detail.slice(0, 300) });
  await recordAuditLog({
    tenantId: conn.tenantId,
    action: "FAILED_LOGIN",
    ip,
    result: "FAILURE",
    metadata: { stage: "sso", connectionId: conn.id, code, detail: detail.slice(0, 300) },
  });
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

/** The address the provider vouches for, or null. */
export function emailFromClaims(claims: IdentityClaims): string | null {
  if (claims.email_verified === false) return null;
  // Microsoft Entra ID often omits `email` and puts the sign-in address in
  // `preferred_username`; it is accepted only when it is an address, and the
  // domain check below applies to it the same way.
  const candidate = asString(claims.email) ?? asString(claims.preferred_username);
  if (!candidate || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(candidate)) return null;
  return candidate.toLowerCase();
}

/**
 * Maps verified claims to an account and an active membership in the
 * connection's tenant, provisioning them when the connection allows it.
 * Exported for tests: the code exchange itself needs a provider.
 */
export async function resolveSsoUser(
  conn: TenantSsoConnection,
  claims: IdentityClaims,
): Promise<{ userId: string; tenantId: string }> {
  const email = emailFromClaims(claims);
  if (!email) throw new SsoError("EMAIL_MISSING", `Provider sent no usable email for sub ${claims.sub}.`);
  if (!conn.emailDomains.includes(emailDomain(email))) {
    throw new SsoError("DOMAIN_NOT_ALLOWED", `${maskEmail(email)} is outside the domains of SSO connection ${conn.id}.`);
  }

  const tenantId = conn.tenantId;
  const user = await prisma.user.findUnique({ where: { email } });

  if (user) {
    if (user.globalRole === "SUPER_ADMIN") {
      throw new SsoError("SUPER_ADMIN_NOT_ALLOWED", `SSO refused for super admin ${user.id}.`);
    }
    if (user.deletedAt) throw new SsoError("ACCOUNT_DISABLED", `User ${user.id} is deleted.`);

    const membership = await prisma.membership.findUnique({ where: { userId_tenantId: { userId: user.id, tenantId } } });
    if (membership?.status === "DISABLED") throw new SsoError("ACCOUNT_DISABLED", `Membership ${membership.id} is disabled.`);

    if (!membership) {
      if (!conn.autoProvision) throw new SsoError("NOT_A_MEMBER", `User ${user.id} has no membership in tenant ${tenantId}.`);
      await prisma.membership.create({ data: { userId: user.id, tenantId, role: conn.defaultRole, status: "ACTIVE" } });
      await recordAuditLog({
        tenantId,
        action: "USER_CREATED",
        targetType: "User",
        targetId: user.id,
        metadata: { via: "sso", connectionId: conn.id, role: conn.defaultRole, existingAccount: true },
      });
    } else if (membership.status === "INVITED") {
      // The provider has just proven control of the invited address, which
      // is what accepting the emailed invitation would have proven.
      await prisma.membership.update({
        where: { id: membership.id },
        data: { status: "ACTIVE", acceptedAt: new Date(), inviteTokenHash: null, inviteExpiresAt: null },
      });
    }

    if (!user.emailVerifiedAt) {
      await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    }
    return { userId: user.id, tenantId };
  }

  if (!conn.autoProvision) throw new SsoError("NOT_A_MEMBER", `No account for ${maskEmail(email)} and auto-provisioning is off.`);

  // The account gets a random password nobody knows; it signs in through
  // the provider. A password reset still works should SSO be switched off.
  const created = await prisma.user.create({
    data: {
      email,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(generateSecureToken(32)),
      firstName: asString(claims.given_name),
      lastName: asString(claims.family_name),
      memberships: { create: { tenantId, role: conn.defaultRole, status: "ACTIVE" } },
    },
  });
  await recordAuditLog({
    tenantId,
    action: "USER_CREATED",
    targetType: "User",
    targetId: created.id,
    metadata: { via: "sso", connectionId: conn.id, role: conn.defaultRole },
  });
  return { userId: created.id, tenantId };
}

// --- Configuration (super admin) ---------------------------------------------

export interface SsoConnectionInput {
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  /** Required when creating; when omitted on update the stored secret is kept. */
  clientSecret?: string;
  emailDomains: string[];
  enforceSso: boolean;
  autoProvision: boolean;
  defaultRole: Role;
}

export class SsoConfigError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const DOMAIN_PATTERN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeDomains(domains: string[]): string[] {
  const out = [...new Set(domains.map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
  for (const d of out) {
    if (!DOMAIN_PATTERN.test(d)) throw new SsoConfigError("INVALID_DOMAIN", `«${d}» ist keine gültige Domain.`);
  }
  if (out.length === 0) throw new SsoConfigError("DOMAIN_REQUIRED", "Mindestens eine E-Mail-Domain ist erforderlich.");
  return out;
}

/** Public view of a connection: never includes the client secret. */
export function describeConnection(conn: TenantSsoConnection | null) {
  if (!conn) return null;
  return {
    enabled: conn.enabled,
    issuerUrl: conn.issuerUrl,
    clientId: conn.clientId,
    hasClientSecret: Boolean(conn.clientSecretEncrypted),
    emailDomains: conn.emailDomains,
    enforceSso: conn.enforceSso,
    autoProvision: conn.autoProvision,
    defaultRole: conn.defaultRole,
    updatedAt: conn.updatedAt,
  };
}

export async function saveSsoConnection(tenantId: string, input: SsoConnectionInput, actorUserId: string) {
  const emailDomains = normalizeDomains(input.emailDomains);
  if (!PROVISIONABLE_ROLES.includes(input.defaultRole)) {
    throw new SsoConfigError("ROLE_NOT_ALLOWED", "Diese Rolle kann nicht automatisch vergeben werden.");
  }

  const taken = await prisma.tenantSsoConnection.findFirst({
    where: { tenantId: { not: tenantId }, emailDomains: { hasSome: emailDomains } },
    select: { emailDomains: true },
  });
  if (taken) {
    const clash = emailDomains.filter((d) => taken.emailDomains.includes(d));
    throw new SsoConfigError("DOMAIN_TAKEN", `Die Domain ${clash.join(", ")} ist bereits einem anderen Mandanten zugeordnet.`);
  }

  try {
    await assertSafeProviderUrl(input.issuerUrl);
  } catch {
    throw new SsoConfigError("ISSUER_NOT_ALLOWED", "Die Issuer-URL ist nicht zulässig (in Produktion nur öffentliche https-Adressen).");
  }

  const existing = await prisma.tenantSsoConnection.findUnique({ where: { tenantId } });
  let clientSecret = input.clientSecret?.trim() || null;
  if (!clientSecret && existing) clientSecret = openSecret("sso-client-secret", existing.clientSecretEncrypted);
  if (!clientSecret) throw new SsoConfigError("CLIENT_SECRET_REQUIRED", "Das Client-Secret ist erforderlich.");

  if (input.enabled) {
    try {
      await verifyProviderReachable(input.issuerUrl, input.clientId, clientSecret);
    } catch (err) {
      logger.warn("SSO discovery failed while saving", { tenantId, error: String(err).slice(0, 300) });
      throw new SsoConfigError(
        "ISSUER_UNREACHABLE",
        "Die Konfiguration des Identity-Providers konnte unter dieser Issuer-URL nicht abgerufen werden.",
      );
    }
  }

  const data = {
    enabled: input.enabled,
    issuerUrl: input.issuerUrl.trim(),
    clientId: input.clientId.trim(),
    clientSecretEncrypted: sealSecret("sso-client-secret", clientSecret),
    emailDomains,
    enforceSso: input.enforceSso,
    autoProvision: input.autoProvision,
    defaultRole: input.defaultRole,
  };
  const conn = await prisma.tenantSsoConnection.upsert({
    where: { tenantId },
    create: { tenantId, ...data },
    update: data,
  });

  await recordAuditLog({
    tenantId,
    actorUserId,
    action: "TENANT_SETTINGS_CHANGED",
    targetType: "TenantSsoConnection",
    targetId: conn.id,
    metadata: {
      sso: true,
      enabled: conn.enabled,
      issuerUrl: conn.issuerUrl,
      emailDomains: conn.emailDomains,
      enforceSso: conn.enforceSso,
      autoProvision: conn.autoProvision,
      defaultRole: conn.defaultRole,
      clientSecretChanged: Boolean(input.clientSecret?.trim()),
    },
  });
  return conn;
}

export async function deleteSsoConnection(tenantId: string, actorUserId: string) {
  const deleted = await prisma.tenantSsoConnection.deleteMany({ where: { tenantId } });
  if (deleted.count > 0) {
    await recordAuditLog({
      tenantId,
      actorUserId,
      action: "TENANT_SETTINGS_CHANGED",
      targetType: "TenantSsoConnection",
      metadata: { sso: true, deleted: true },
    });
  }
}
