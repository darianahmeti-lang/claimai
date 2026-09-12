import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { request, type APIRequestContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

/**
 * Reads the newest message the mock email provider wrote for `recipient`
 * (see src/emails/mock-provider.ts, which names each file
 * `<timestamp>-<sanitized recipient>.html`). Lets the E2E tests follow the
 * real journeys — confirmation links, invitation links — instead of
 * reaching into the database to flip flags.
 */
function newestEmailFor(recipient: string): string {
  const outbox = path.join(process.cwd(), ".local-outbox");
  // Addresses are stored (and therefore mailed) lower-cased, so match on
  // the lower-cased form rather than whatever casing the caller used.
  const suffix = `-${recipient.toLowerCase().replace(/[^a-z0-9]/gi, "_")}.html`;
  const newest = fs
    .readdirSync(outbox)
    .filter((f) => f.toLowerCase().endsWith(suffix))
    .sort()
    .pop();
  if (!newest) throw new Error(`No email found in .local-outbox for ${recipient}`);
  return fs.readFileSync(path.join(outbox, newest), "utf-8");
}

export function verificationLinkFor(recipient: string): string {
  const match = newestEmailFor(recipient).match(/\/verify-email\?token=([A-Za-z0-9_%-]+)/);
  if (!match) throw new Error(`No verification link in the email sent to ${recipient}`);
  return `/verify-email?token=${match[1]}`;
}

/** The raw token from that link, for driving the API directly. */
export function verificationTokenFor(recipient: string): string {
  return decodeURIComponent(verificationLinkFor(recipient).split("token=")[1]);
}

export function invitationLinkFor(recipient: string): string {
  const match = newestEmailFor(recipient).match(/\/einladung\?token=([A-Za-z0-9_%-]+)/);
  if (!match) throw new Error(`No invitation link in the email sent to ${recipient}`);
  return `/einladung?token=${match[1]}`;
}

export function invitationTokenFor(recipient: string): string {
  return decodeURIComponent(invitationLinkFor(recipient).split("token=")[1]);
}

/** An authenticated API client for an existing user, via a real session row. */
export async function clientForUser(baseURL: string | undefined, prisma: PrismaClient, userId: string): Promise<APIRequestContext> {
  const token = crypto.randomBytes(32).toString("base64url");
  await prisma.session.create({
    data: {
      userId,
      tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3600_000),
      mfaVerified: false,
    },
  });

  const seed = await request.newContext({ baseURL });
  await seed.get("/login"); // picks up the CSRF cookie
  const { cookies } = await seed.storageState();
  const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
  const base = { domain, path: "/", expires: Date.now() / 1000 + 3600, httpOnly: true, secure: false, sameSite: "Lax" as const };
  const csrf = cookies.find((c) => c.name === "claimai_csrf");

  return request.newContext({
    baseURL,
    storageState: {
      cookies: [
        { ...base, name: "claimai_session", value: token },
        ...(csrf ? [{ ...base, name: csrf.name, value: csrf.value }] : []),
      ],
      origins: [],
    },
    extraHTTPHeaders: csrf ? { "x-csrf-token": csrf.value } : {},
  });
}

export interface OnboardedTenant {
  tenantId: string;
  tenantSlug: string;
  adminUserId: string;
  adminEmail: string;
  adminPassword: string;
}

/**
 * Walks the real onboarding path an insurer goes through: a super admin
 * creates the tenant and invites its first administrator, who activates
 * the account from the emailed link. There is no self-service signup, so
 * this is the only way a tenant comes into existence.
 */
export async function onboardTenant(
  baseURL: string | undefined,
  prisma: PrismaClient,
  label: string,
): Promise<OnboardedTenant> {
  const unique = `${label}-${crypto.randomUUID().slice(0, 8)}`.toLowerCase();
  const adminEmail = `admin-${unique}@example.invalid`;
  const adminPassword = "correct-horse-battery-staple-1";

  const superAdmin = await prisma.user.create({
    data: {
      email: `superadmin-${unique}@example.invalid`,
      passwordHash: "unused",
      emailVerifiedAt: new Date(),
      globalRole: "SUPER_ADMIN",
    },
  });

  const api = await clientForUser(baseURL, prisma, superAdmin.id);
  const res = await api.post("/api/v1/admin/tenants", {
    data: { name: `Versicherung ${unique}`, slug: `vers-${unique}`, adminEmail },
  });
  if (!res.ok()) throw new Error(`Tenant creation failed: ${res.status()} ${await res.text()}`);
  const { tenant } = await res.json();

  // The invited admin activates their own access from the emailed link.
  const anon = await request.newContext({ baseURL });
  await anon.get("/login");
  const csrf = (await anon.storageState()).cookies.find((c) => c.name === "claimai_csrf")?.value ?? "";
  const accept = await anon.post("/api/v1/auth/accept-invitation", {
    headers: { "x-csrf-token": csrf },
    data: {
      token: invitationTokenFor(adminEmail),
      password: adminPassword,
      firstName: "Erika",
      lastName: "Musterfrau",
    },
  });
  if (!accept.ok()) throw new Error(`Invitation acceptance failed: ${accept.status()} ${await accept.text()}`);

  const adminUser = await prisma.user.findUniqueOrThrow({ where: { email: adminEmail } });
  return { tenantId: tenant.id, tenantSlug: tenant.slug, adminUserId: adminUser.id, adminEmail, adminPassword };
}
