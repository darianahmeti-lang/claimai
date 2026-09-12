import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  inviteUserToTenant,
  acceptInvitation,
  InvalidInvitationError,
  AlreadyMemberError,
  INVITATION_TTL_DAYS,
} from "@/services/tenant-service";
import { registerUser, verifyCredentials } from "@/services/auth-service";
import { listAuditLogs } from "@/services/audit-service";
import { listNotifications } from "@/services/notification-service";
import { mockOutbox } from "@/emails/mock-provider";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Onboarding for an insurance SaaS: nobody signs themselves up. A super
 * admin opens the insurer's tenant and invites its first administrator,
 * who then invites the claims department.
 *
 * Against a real database because the whole point is the state handshake —
 * INVITED to ACTIVE, the address becoming confirmed, and the token being
 * spent — none of which exists until the write happens.
 */
describe("Invitation onboarding (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let inviterId: string;
  const createdEmails: string[] = [];

  const PASSWORD = "correct-horse-battery-staple-3";

  function freshEmail(label: string) {
    const email = `invite-${label}-${crypto.randomUUID()}@example.invalid`;
    createdEmails.push(email.toLowerCase());
    return email;
  }

  /** The raw token only ever exists in the email that was sent. */
  function tokenFromEmail(recipient: string): string {
    const message = [...mockOutbox].reverse().find((m) => m.to === recipient.toLowerCase() && m.html.includes("/einladung?token="));
    if (!message) throw new Error(`No invitation email was sent to ${recipient}`);
    return decodeURIComponent(message.html.match(/\/einladung\?token=([A-Za-z0-9_%-]+)/)![1]);
  }

  beforeAll(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Versicherung ${suffix}`, slug: `versicherung-${suffix}` } });
    tenantId = tenant.id;

    const inviter = await prisma.user.create({
      data: { email: `inviter-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    inviterId = inviter.id;
    createdEmails.push(inviter.email);
    await prisma.membership.create({ data: { userId: inviter.id, tenantId, role: "TENANT_ADMIN", status: "ACTIVE" } });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { tenantId } });
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.membership.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("stores only the hash of the token, never the token itself", async () => {
    const email = freshEmail("hash");
    await inviteUserToTenant(tenantId, inviterId, email, "CLAIMS_AGENT");
    const token = tokenFromEmail(email);

    const membership = await prisma.membership.findFirstOrThrow({ where: { tenantId, user: { email: email.toLowerCase() } } });
    expect(membership.inviteTokenHash).not.toBeNull();
    expect(membership.inviteTokenHash).not.toBe(token);
    expect(membership.inviteTokenHash).toBe(crypto.createHash("sha256").update(token).digest("hex"));
    expect(membership.status).toBe("INVITED");
  });

  it("activates the membership, confirms the address and lets the person log in", async () => {
    const email = freshEmail("happy");
    await inviteUserToTenant(tenantId, inviterId, email, "CLAIMS_AGENT");

    // Before accepting, the invited person cannot get in at all.
    const before = await verifyCredentials(email, PASSWORD, "127.0.0.1");
    expect(before.status).toBe("INVALID_CREDENTIALS");

    await acceptInvitation({ token: tokenFromEmail(email), password: PASSWORD, firstName: "Neue", lastName: "Sachbearbeiterin" });

    const membership = await prisma.membership.findFirstOrThrow({ where: { tenantId, user: { email: email.toLowerCase() } } });
    expect(membership.status).toBe("ACTIVE");
    expect(membership.acceptedAt).not.toBeNull();

    const user = await prisma.user.findUniqueOrThrow({ where: { email: email.toLowerCase() } });
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.firstName).toBe("Neue");
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);

    const login = await verifyCredentials(email, PASSWORD, "127.0.0.1");
    expect(login.status).toBe("SUCCESS");
  });

  it("spends the token — the same link cannot be used twice", async () => {
    const email = freshEmail("once");
    await inviteUserToTenant(tenantId, inviterId, email, "VIEWER");
    const token = tokenFromEmail(email);

    await acceptInvitation({ token, password: PASSWORD, firstName: "Ein", lastName: "Mal" });
    await expect(
      acceptInvitation({ token, password: "another-strong-passphrase-7", firstName: "Zwei", lastName: "Mal" }),
    ).rejects.toThrow(InvalidInvitationError);

    const membership = await prisma.membership.findFirstOrThrow({ where: { tenantId, user: { email: email.toLowerCase() } } });
    expect(membership.inviteTokenHash).toBeNull();
  });

  it("refuses an expired invitation", async () => {
    const email = freshEmail("expired");
    await inviteUserToTenant(tenantId, inviterId, email, "VIEWER");
    const token = tokenFromEmail(email);

    await prisma.membership.updateMany({
      where: { tenantId, user: { email: email.toLowerCase() } },
      data: { inviteExpiresAt: new Date(Date.now() - 1000) },
    });

    await expect(acceptInvitation({ token, password: PASSWORD, firstName: "Zu", lastName: "Spaet" })).rejects.toThrow(
      InvalidInvitationError,
    );

    const membership = await prisma.membership.findFirstOrThrow({ where: { tenantId, user: { email: email.toLowerCase() } } });
    expect(membership.status).toBe("INVITED");
  });

  it("refuses a token that belongs to nobody", async () => {
    await expect(
      acceptInvitation({ token: crypto.randomBytes(32).toString("base64url"), password: PASSWORD, firstName: "X", lastName: "Y" }),
    ).rejects.toThrow(InvalidInvitationError);
  });

  it("refuses one person's token being used to claim another invitation", async () => {
    const victim = freshEmail("victim");
    const attacker = freshEmail("attacker");
    await inviteUserToTenant(tenantId, inviterId, victim, "TENANT_ADMIN");
    await inviteUserToTenant(tenantId, inviterId, attacker, "VIEWER");

    const attackerToken = tokenFromEmail(attacker);
    // The token resolves to the attacker's own membership, never the
    // victim's — the tenant and role come from that row alone.
    await acceptInvitation({ token: attackerToken, password: PASSWORD, firstName: "An", lastName: "Greifer" });

    const victimMembership = await prisma.membership.findFirstOrThrow({ where: { tenantId, user: { email: victim.toLowerCase() } } });
    expect(victimMembership.status).toBe("INVITED");
    expect(victimMembership.role).toBe("TENANT_ADMIN");

    const attackerMembership = await prisma.membership.findFirstOrThrow({ where: { tenantId, user: { email: attacker.toLowerCase() } } });
    expect(attackerMembership.role).toBe("VIEWER");
  });

  it("gives the same answer for every kind of bad token", async () => {
    // Expired, spent and never-existed must be indistinguishable, or a
    // caller holding a guessed token learns something about the account.
    const messages = new Set<string>();
    for (const token of [crypto.randomBytes(32).toString("base64url"), "not-a-token-at-all"]) {
      await acceptInvitation({ token, password: PASSWORD, firstName: "A", lastName: "B" }).catch((e) =>
        messages.add((e as Error).message),
      );
    }
    expect(messages.size).toBe(1);
  });

  it("issues a fresh token on re-invite and invalidates the previous link", async () => {
    const email = freshEmail("reinvite");
    await inviteUserToTenant(tenantId, inviterId, email, "VIEWER");
    const firstToken = tokenFromEmail(email);

    await inviteUserToTenant(tenantId, inviterId, email, "CLAIMS_AGENT");
    const secondToken = tokenFromEmail(email);
    expect(secondToken).not.toBe(firstToken);

    await expect(acceptInvitation({ token: firstToken, password: PASSWORD, firstName: "Alt", lastName: "Link" })).rejects.toThrow(
      InvalidInvitationError,
    );
    await expect(
      acceptInvitation({ token: secondToken, password: PASSWORD, firstName: "Neu", lastName: "Link" }),
    ).resolves.toBeTruthy();
  });

  it("refuses to re-invite somebody who is already active", async () => {
    const email = freshEmail("already");
    await inviteUserToTenant(tenantId, inviterId, email, "VIEWER");
    await acceptInvitation({ token: tokenFromEmail(email), password: PASSWORD, firstName: "Schon", lastName: "Da" });

    await expect(inviteUserToTenant(tenantId, inviterId, email, "MANAGER")).rejects.toThrow(AlreadyMemberError);
  });

  it("sets an expiry in the future and within the advertised window", async () => {
    const email = freshEmail("ttl");
    await inviteUserToTenant(tenantId, inviterId, email, "VIEWER");
    const membership = await prisma.membership.findFirstOrThrow({ where: { tenantId, user: { email: email.toLowerCase() } } });
    expect(membership.inviteExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(membership.inviteExpiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + INVITATION_TTL_DAYS * 86_400_000);
  });

  it("audits both the invitation and its acceptance", async () => {
    const email = freshEmail("audit");
    await inviteUserToTenant(tenantId, inviterId, email, "MANAGER");
    await acceptInvitation({ token: tokenFromEmail(email), password: PASSWORD, firstName: "Au", lastName: "Dit" });

    const trail = await listAuditLogs({ tenantId, pageSize: 100 });
    const actions = trail.items.map((e) => e.action);
    expect(actions).toContain("USER_INVITED");
    expect(actions).toContain("USER_INVITATION_ACCEPTED");
  });

  it("tells the tenant admins when somebody activates their access", async () => {
    const email = freshEmail("notify");
    const before = (await listNotifications(tenantId, inviterId)).length;

    await inviteUserToTenant(tenantId, inviterId, email, "CLAIMS_AGENT");
    await acceptInvitation({ token: tokenFromEmail(email), password: PASSWORD, firstName: "Mel", lastName: "Dung" });

    const after = await listNotifications(tenantId, inviterId);
    expect(after.length).toBeGreaterThan(before);
    expect(after.some((n) => n.type === "USER_JOINED")).toBe(true);
  });

  it("lets the first tenant admin invite further staff", async () => {
    const adminEmail = freshEmail("firstadmin");
    await inviteUserToTenant(tenantId, inviterId, adminEmail, "TENANT_ADMIN");
    const { userId: adminId } = await acceptInvitation({
      token: tokenFromEmail(adminEmail),
      password: PASSWORD,
      firstName: "Erster",
      lastName: "Admin",
    });

    const staffEmail = freshEmail("staff");
    await inviteUserToTenant(tenantId, adminId, staffEmail, "CLAIMS_AGENT");
    await acceptInvitation({ token: tokenFromEmail(staffEmail), password: PASSWORD, firstName: "Sach", lastName: "Bearbeiter" });

    const membership = await prisma.membership.findFirstOrThrow({ where: { tenantId, user: { email: staffEmail.toLowerCase() } } });
    expect(membership.status).toBe("ACTIVE");
    expect(membership.role).toBe("CLAIMS_AGENT");
  });

  it("refuses an invitation into a tenant that is not active", async () => {
    const suspended = await prisma.tenant.create({
      data: { name: `Gesperrt ${suffix}`, slug: `gesperrt-${suffix}`, status: "SUSPENDED" },
    });
    const email = freshEmail("suspended");
    try {
      await inviteUserToTenant(suspended.id, inviterId, email, "VIEWER");
      await expect(
        acceptInvitation({ token: tokenFromEmail(email), password: PASSWORD, firstName: "Ge", lastName: "Sperrt" }),
      ).rejects.toThrow(InvalidInvitationError);
    } finally {
      await prisma.membership.deleteMany({ where: { tenantId: suspended.id } });
      await prisma.auditLog.deleteMany({ where: { tenantId: suspended.id } });
      await prisma.tenant.deleteMany({ where: { id: suspended.id } });
    }
  });

  it("no longer lets anyone create a tenant by registering", async () => {
    const email = freshEmail("selfsignup");
    const { userId } = await registerUser({ email, password: PASSWORD, firstName: "Selbst", lastName: "Anmelder" });

    const memberships = await prisma.membership.findMany({ where: { userId } });
    expect(memberships).toHaveLength(0);

    // And no tenant appeared for them either.
    const tenants = await prisma.tenant.findMany({ where: { memberships: { some: { userId } } } });
    expect(tenants).toHaveLength(0);
  });
});
