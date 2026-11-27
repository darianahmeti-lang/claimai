import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { createClaim } from "@/services/claim-service";
import {
  createClaimantRequest,
  listClaimantRequests,
  revokeClaimantRequest,
  resolveClaimantToken,
  claimantPageData,
  recordClaimantReply,
  ClaimantRequestError,
} from "@/services/claimant-request-service";
import { processEmailSendJob } from "@/services/email-service";
import { setMemberActive, changeUserRole, RoleChangeRefusedError } from "@/services/tenant-service";
import { hashToken } from "@/security/password";
import { sealSecret } from "@/security/secret-box";
import { ForbiddenError } from "@/server/tenant-context";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Phase 3: questions to claimants (F1) and deactivating team members (F2).
 * Synthetic records only; e-mails go to the in-memory mock outbox.
 */
describe("Claimant requests and member deactivation (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const tenants: string[] = [];
  const users: string[] = [];

  async function setup(label: string) {
    const tenant = await prisma.tenant.create({ data: { name: `Rückfrage ${label} ${suffix}`, slug: `rueckfrage-${label}-${suffix}` } });
    tenants.push(tenant.id);
    const mk = async (role: "TENANT_ADMIN" | "CLAIMS_AGENT", name: string) => {
      const u = await prisma.user.create({ data: { email: `rf-${label}-${name}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() } });
      users.push(u.id);
      await prisma.membership.create({ data: { userId: u.id, tenantId: tenant.id, role, status: "ACTIVE" } });
      return u.id;
    };
    const admin = await mk("TENANT_ADMIN", "admin");
    const agent = await mk("CLAIMS_AGENT", "agent");
    const { claim } = await createClaim(
      tenant.id,
      {
        firstName: "Rita",
        lastName: "Rückfrage",
        email: `rf-${label}-claimant-${suffix}@example.invalid`,
        claimType: "Haushalt",
        incidentDate: "2026-06-01T00:00:00.000Z",
        description: "Synthetischer Fall für Rückfragen.",
      },
      { source: "API" },
    );
    await prisma.claim.update({ where: { id: claim.id }, data: { status: "MANUAL_REVIEW" } });
    return { tenantId: tenant.id, admin, agent, claimId: claim.id };
  }

  let a: Awaited<ReturnType<typeof setup>>;
  let b: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    a = await setup("a");
    b = await setup("b");
  });

  afterAll(async () => {
    await prisma.emailEvent.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.notification.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.membership.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  /**
   * Sends the queued e-mail for a request the way the worker does and returns
   * its link token. A worker running alongside (local E2E setup) may have sent
   * it already; either way the mock provider writes it to .local-outbox.
   */
  async function sendAndGetToken(requestId: string, marker: string) {
    const event = await prisma.emailEvent.findUniqueOrThrow({ where: { idempotencyKey: `claimant-request:${requestId}` } });
    await processEmailSendJob(event.id);
    for (let i = 0; i < 50 && (await prisma.emailEvent.findUniqueOrThrow({ where: { id: event.id } })).status !== "SENT"; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const dir = path.join(process.cwd(), ".local-outbox");
    const html = fs
      .readdirSync(dir)
      .sort()
      .reverse()
      .map((f) => fs.readFileSync(path.join(dir, f), "utf-8"))
      .find((h) => h.includes(marker));
    const token = /\/rueckfrage\/([A-Za-z0-9_-]+)/.exec(html ?? "")?.[1];
    return { html, token: token!, event };
  }

  describe("F1: questions to the claimant", () => {
    let requestId: string;
    let token: string;

    it("creates the question as a customer-visible message, queues the e-mail and sets 'Info benötigt'", async () => {
      const res = await createClaimantRequest(a.tenantId, a.claimId, { userId: a.agent, role: "CLAIMS_AGENT" }, {
        question: `Bitte senden Sie uns die Rechnung des Sanitärs. [${suffix}-q1]`,
        markNeedsInformation: true,
      });
      requestId = res.id;
      const message = await prisma.message.findUniqueOrThrow({ where: { id: res.messageId } });
      expect(message).toMatchObject({ visibility: "CUSTOMER", authorType: "AGENT" });
      expect((await prisma.claim.findUniqueOrThrow({ where: { id: a.claimId } })).status).toBe("NEEDS_INFORMATION");
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: a.tenantId, action: "CLAIMANT_REQUEST_SENT" } });
      expect(JSON.stringify(audit.metadata)).not.toContain("Rechnung des Sanitärs");
    });

    it("sends an e-mail with the link, then erases the stored token", async () => {
      const sent = await sendAndGetToken(requestId, `[${suffix}-q1]`);
      token = sent.token;
      expect(sent.html).toContain("Bitte senden Sie uns die Rechnung des Sanitärs.");
      expect(token.length).toBeGreaterThan(30);
      const stored = await prisma.claimantRequest.findUniqueOrThrow({ where: { id: requestId } });
      expect(stored.sealedToken).toBeNull();
      expect(stored.tokenHash).toBe(hashToken(token));
      // The insurer's claim notification status is not touched by claimant mail.
      expect((await prisma.emailEvent.findUniqueOrThrow({ where: { id: sent.event.id } })).status).toBe("SENT");
    });

    it("lists requests without exposing token material", async () => {
      const list = await listClaimantRequests(a.tenantId, a.claimId);
      expect(list[0]).toMatchObject({ id: requestId, emailPending: false });
      expect(JSON.stringify(list)).not.toMatch(/sealedToken|tokenHash/);
    });

    it("shows the claimant only the claim basics and customer-visible messages", async () => {
      await prisma.message.create({ data: { tenantId: a.tenantId, claimId: a.claimId, authorType: "AGENT", visibility: "INTERNAL", body: "Interne Notiz: Betrug?" } });
      const page = await claimantPageData(token);
      expect(page?.messages.map((m) => m.body)).toEqual([`Bitte senden Sie uns die Rechnung des Sanitärs. [${suffix}-q1]`]);
      expect(JSON.stringify(page)).not.toContain("Interne Notiz");
    });

    it("records the answer as a message, sets respondedAt and notifies staff", async () => {
      const res = await recordClaimantReply(token, "Die Rechnung lade ich hoch.", 1);
      expect(res).toEqual({ tenantId: a.tenantId, claimId: a.claimId });
      expect(await prisma.message.count({ where: { claimId: a.claimId, authorType: "CUSTOMER", body: "Die Rechnung lade ich hoch." } })).toBe(1);
      expect((await prisma.claimantRequest.findUniqueOrThrow({ where: { id: requestId } })).respondedAt).not.toBeNull();
      expect(await prisma.notification.count({ where: { tenantId: a.tenantId, type: "CLAIMANT_REPLY" } })).toBeGreaterThan(0);
    });

    it("refuses an empty answer", async () => {
      await expect(recordClaimantReply(token, "", 0)).rejects.toBeInstanceOf(ClaimantRequestError);
    });

    it("rejects unknown, malformed, expired and revoked links alike", async () => {
      expect(await resolveClaimantToken("x".repeat(43))).toBeNull();
      expect(await resolveClaimantToken("../../etc/passwd")).toBeNull();

      const r2 = await createClaimantRequest(a.tenantId, a.claimId, { userId: a.agent, role: "CLAIMS_AGENT" }, { question: `Zweite Frage [${suffix}-q2]`, markNeedsInformation: false });
      const { token: t2 } = await sendAndGetToken(r2.id, `[${suffix}-q2]`);
      expect(await resolveClaimantToken(t2)).not.toBeNull();
      await prisma.claimantRequest.update({ where: { id: r2.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await resolveClaimantToken(t2)).toBeNull();

      const r3 = await createClaimantRequest(a.tenantId, a.claimId, { userId: a.agent, role: "CLAIMS_AGENT" }, { question: `Dritte Frage [${suffix}-q3]`, markNeedsInformation: false });
      const { token: t3 } = await sendAndGetToken(r3.id, `[${suffix}-q3]`);
      expect(await revokeClaimantRequest(a.tenantId, a.claimId, r3.id, a.agent)).toBe(true);
      expect(await resolveClaimantToken(t3)).toBeNull();
      expect(await recordClaimantReply(t3, "zu spät", 0)).toBeNull();
    });

    it("does not send an e-mail for a request revoked before sending, and does not retry it", async () => {
      // Built directly and never queued, so no worker running alongside can
      // send it first. The sealed token is still there: the revocation alone
      // must stop the e-mail.
      const message = await prisma.message.create({
        data: { tenantId: a.tenantId, claimId: a.claimId, authorType: "AGENT", visibility: "CUSTOMER", authorUserId: a.agent, body: `Widerrufen [${suffix}-qr]` },
      });
      const r = await prisma.claimantRequest.create({
        data: {
          tenantId: a.tenantId,
          claimId: a.claimId,
          messageId: message.id,
          tokenHash: hashToken(`revoked-${suffix}`),
          sealedToken: sealSecret("claimant-link", `revoked-token-${suffix}-xxxxxxxxxxxx`),
          expiresAt: new Date(Date.now() + 86_400_000),
          revokedAt: new Date(),
        },
      });
      const event = await prisma.emailEvent.create({
        data: { tenantId: a.tenantId, claimId: a.claimId, to: "claimant@example.invalid", subject: "Rückfrage", template: "claimant-request", idempotencyKey: `claimant-request:${r.id}` },
      });
      await expect(processEmailSendJob(event.id)).resolves.toBeUndefined();
      expect((await prisma.emailEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe("CANCELLED");
      const dir = path.join(process.cwd(), ".local-outbox");
      const leaked = fs.existsSync(dir) && fs.readdirSync(dir).some((f) => fs.readFileSync(path.join(dir, f), "utf-8").includes(`[${suffix}-qr]`));
      expect(leaked).toBe(false);
    });

    it("stops the link once the claim is closed", async () => {
      const r = await createClaimantRequest(b.tenantId, b.claimId, { userId: b.agent, role: "CLAIMS_AGENT" }, { question: `Frage B [${suffix}-qb]`, markNeedsInformation: false });
      const { token: tb } = await sendAndGetToken(r.id, `[${suffix}-qb]`);
      await prisma.claim.update({ where: { id: b.claimId }, data: { status: "CLOSED" } });
      expect(await resolveClaimantToken(tb)).toBeNull();
      await expect(
        createClaimantRequest(b.tenantId, b.claimId, { userId: b.agent, role: "CLAIMS_AGENT" }, { question: "Noch eine", markNeedsInformation: false }),
      ).rejects.toBeInstanceOf(ClaimantRequestError);
      await prisma.claim.update({ where: { id: b.claimId }, data: { status: "MANUAL_REVIEW" } });
    });

    it("stops the link once the claimant's data was deleted", async () => {
      const r = await createClaimantRequest(b.tenantId, b.claimId, { userId: b.agent, role: "CLAIMS_AGENT" }, { question: `Frage D [${suffix}-qd]`, markNeedsInformation: false });
      const { token } = await sendAndGetToken(r.id, `[${suffix}-qd]`);
      expect(await resolveClaimantToken(token)).not.toBeNull();
      const claim = await prisma.claim.findUniqueOrThrow({ where: { id: b.claimId } });
      await prisma.customer.update({ where: { id: claim.customerId }, data: { deletedAt: new Date() } });
      expect(await resolveClaimantToken(token)).toBeNull();
      expect(await claimantPageData(token)).toBeNull();
      await prisma.customer.update({ where: { id: claim.customerId }, data: { deletedAt: null } });
    });

    it("stays inside the tenant: no question to, listing of, or revoking on another tenant's claim", async () => {
      await expect(
        createClaimantRequest(b.tenantId, a.claimId, { userId: b.agent, role: "CLAIMS_AGENT" }, { question: "Fremder Fall", markNeedsInformation: false }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect(await listClaimantRequests(b.tenantId, a.claimId)).toEqual([]);
      const own = (await listClaimantRequests(a.tenantId, a.claimId))[0];
      expect(await revokeClaimantRequest(b.tenantId, a.claimId, own.id, b.agent)).toBe(false);
    });
  });

  describe("F2: deactivating team members", () => {
    it("ends every session of the person at once and records it", async () => {
      await prisma.session.create({ data: { userId: a.agent, tokenHash: `s-${suffix}-1`, expiresAt: new Date(Date.now() + 3600_000) } });
      await setMemberActive(a.tenantId, a.admin, a.agent, false);
      expect((await prisma.membership.findFirstOrThrow({ where: { userId: a.agent, tenantId: a.tenantId } })).status).toBe("DISABLED");
      expect(await prisma.session.count({ where: { userId: a.agent, revokedAt: null } })).toBe(0);
      expect(await prisma.auditLog.count({ where: { tenantId: a.tenantId, action: "USER_DEACTIVATED", targetId: a.agent } })).toBe(1);
    });

    it("reactivates the membership", async () => {
      await setMemberActive(a.tenantId, a.admin, a.agent, true);
      expect((await prisma.membership.findFirstOrThrow({ where: { userId: a.agent, tenantId: a.tenantId } })).status).toBe("ACTIVE");
      expect(await prisma.auditLog.count({ where: { tenantId: a.tenantId, action: "USER_REACTIVATED", targetId: a.agent } })).toBe(1);
    });

    it("refuses to deactivate oneself and the last active admin", async () => {
      await expect(setMemberActive(a.tenantId, a.admin, a.admin, false)).rejects.toBeInstanceOf(RoleChangeRefusedError);
      const second = await prisma.user.create({ data: { email: `rf-second-admin-${suffix}@example.invalid`, passwordHash: "unused" } });
      users.push(second.id);
      await prisma.membership.create({ data: { userId: second.id, tenantId: a.tenantId, role: "TENANT_ADMIN", status: "ACTIVE" } });
      // With two admins one may go; the remaining one is protected.
      await setMemberActive(a.tenantId, second.id, a.admin, false);
      await expect(setMemberActive(a.tenantId, a.admin, second.id, false)).rejects.toBeInstanceOf(RoleChangeRefusedError);
      await setMemberActive(a.tenantId, second.id, a.admin, true);
    });

    it("cancels an open invitation when an invited person is deactivated", async () => {
      const invited = await prisma.user.create({ data: { email: `rf-invited-${suffix}@example.invalid`, passwordHash: "unused" } });
      users.push(invited.id);
      await prisma.membership.create({
        data: { userId: invited.id, tenantId: a.tenantId, role: "CLAIMS_AGENT", status: "INVITED", invitedAt: new Date(), inviteTokenHash: `inv-${suffix}`, inviteExpiresAt: new Date(Date.now() + 86_400_000) },
      });
      await setMemberActive(a.tenantId, a.admin, invited.id, false);
      expect(await prisma.membership.findFirstOrThrow({ where: { userId: invited.id, tenantId: a.tenantId } })).toMatchObject({ status: "DISABLED", inviteTokenHash: null });
      // A cancelled invitation is not turned into access by "reactivating": invite again instead.
      await expect(setMemberActive(a.tenantId, a.admin, invited.id, true)).rejects.toBeInstanceOf(RoleChangeRefusedError);
      expect((await prisma.membership.findFirstOrThrow({ where: { userId: invited.id, tenantId: a.tenantId } })).status).toBe("DISABLED");
    });

    it("cannot reach a member of another tenant", async () => {
      await expect(setMemberActive(b.tenantId, b.admin, a.agent, false)).rejects.toBeInstanceOf(RoleChangeRefusedError);
      expect((await prisma.membership.findFirstOrThrow({ where: { userId: a.agent, tenantId: a.tenantId } })).status).toBe("ACTIVE");
    });

    it("does not log a person out of another tenant they still work for", async () => {
      const both = await prisma.user.create({ data: { email: `rf-both-${suffix}@example.invalid`, passwordHash: "unused" } });
      users.push(both.id);
      await prisma.membership.create({ data: { userId: both.id, tenantId: a.tenantId, role: "CLAIMS_AGENT", status: "ACTIVE" } });
      await prisma.membership.create({ data: { userId: both.id, tenantId: b.tenantId, role: "CLAIMS_AGENT", status: "ACTIVE" } });
      await prisma.session.create({ data: { userId: both.id, tokenHash: `s-${suffix}-both`, expiresAt: new Date(Date.now() + 3600_000) } });

      await setMemberActive(a.tenantId, a.admin, both.id, false);
      expect(await prisma.session.count({ where: { userId: both.id, revokedAt: null } })).toBe(1);
      expect(await prisma.membership.count({ where: { userId: both.id, status: "ACTIVE" } })).toBe(1);

      // Once the last tenant deactivates the person too, the session ends.
      await setMemberActive(b.tenantId, b.admin, both.id, false);
      expect(await prisma.session.count({ where: { userId: both.id, revokedAt: null } })).toBe(0);
    });
    it("keeps one admin when two admins demote or deactivate each other at the same moment", async () => {
      const t = await prisma.tenant.create({ data: { name: `Race ${suffix}`, slug: `race-${suffix}` } });
      tenants.push(t.id);
      const mk = async (n: string) => {
        const u = await prisma.user.create({ data: { email: `rf-race-${n}-${suffix}@example.invalid`, passwordHash: "unused" } });
        users.push(u.id);
        await prisma.membership.create({ data: { userId: u.id, tenantId: t.id, role: "TENANT_ADMIN", status: "ACTIVE" } });
        return u.id;
      };
      const [x, y] = [await mk("x"), await mk("y")];
      const results = await Promise.allSettled([changeUserRole(t.id, x, y, "MANAGER"), setMemberActive(t.id, y, x, false)]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await prisma.membership.count({ where: { tenantId: t.id, role: "TENANT_ADMIN", status: "ACTIVE" } })).toBe(1);
    });

    it("does not count a deleted account as the remaining admin, nor protect it", async () => {
      const t = await prisma.tenant.create({ data: { name: `Deleted admin ${suffix}`, slug: `deladm-${suffix}` } });
      tenants.push(t.id);
      const live = await prisma.user.create({ data: { email: `rf-live-${suffix}@example.invalid`, passwordHash: "unused" } });
      const gone = await prisma.user.create({ data: { email: `rf-gone-${suffix}@example.invalid`, passwordHash: "unused", deletedAt: new Date() } });
      users.push(live.id, gone.id);
      for (const u of [live.id, gone.id]) await prisma.membership.create({ data: { userId: u, tenantId: t.id, role: "TENANT_ADMIN", status: "ACTIVE" } });
      // The deleted account's membership can be cleaned up...
      await setMemberActive(t.id, live.id, gone.id, false);
      // ...but it never stands in for the last live admin.
      await expect(changeUserRole(t.id, live.id, live.id, "MANAGER")).rejects.toBeInstanceOf(RoleChangeRefusedError);
    });
  });
});
