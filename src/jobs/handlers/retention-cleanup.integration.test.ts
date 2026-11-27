import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getStorageProvider } from "@/storage";
import { runRetentionCleanup, HARD_DELETE_GRACE_DAYS, EMAIL_EVENT_RETENTION_DAYS } from "@/jobs/handlers/retention-cleanup";
import { createDeletionRequest } from "@/services/privacy-service";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Deletion that actually deletes: after the grace period, soft-deleted claims
 * leave nothing behind (files, documents, messages, notifications, e-mail
 * records), customers are removed or anonymised, deleted accounts are
 * anonymised, and finished e-mail records expire. Nothing inside the grace
 * period is touched. Synthetic records in an own tenant; files in the local
 * mock storage.
 */
describe("Retention cleanup (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);
  let tenantId: string, staff: string;

  async function customer(n: string, deletedAt: Date | null = null) {
    return prisma.customer.create({
      data: {
        tenantId,
        firstName: "Rosa",
        lastName: `Retention${n}`,
        email: `ret-${n}-${suffix}@example.invalid`,
        phone: "+41 79 000 00 00",
        addressLine: "Musterweg 1",
        postalCode: "8001",
        city: "Zürich",
        country: "CH",
        deletedAt,
      },
    });
  }
  async function claim(customerId: string, n: string, data: { status?: "MANUAL_REVIEW" | "CLOSED"; deletedAt?: Date | null; closedAt?: Date | null } = {}) {
    return prisma.claim.create({
      data: {
        tenantId,
        customerId,
        claimNumber: `RET-${suffix}-${n}`,
        claimType: "Hausrat",
        incidentDate: new Date("2016-01-01"),
        description: "Synthetischer Fall mit Personendaten.",
        status: data.status ?? "CLOSED",
        deletedAt: data.deletedAt ?? null,
        closedAt: data.closedAt ?? null,
      },
    });
  }
  async function storedDocument(claimId: string, deletedAt: Date | null = null) {
    const storageKey = `claims/${tenantId}/${claimId}/${crypto.randomUUID()}`;
    await getStorageProvider().putObject({ key: storageKey, body: Buffer.from("%PDF-1.4 synthetisch"), contentType: "application/pdf" });
    const doc = await prisma.document.create({
      data: {
        tenantId,
        claimId,
        storageKey,
        originalFilename: "arztbericht.pdf",
        sanitizedFilename: "arztbericht.pdf",
        mimeType: "application/pdf",
        size: 20,
        checksumSha256: crypto.randomUUID(),
        scanStatus: "CLEAN",
        deletedAt,
      },
    });
    return doc;
  }
  const fileExists = async (key: string) => getStorageProvider().getObject(key).then(() => true, () => false);

  let oldDeleted: { claimId: string; docKey: string; docId: string };
  let recentDeleted: string;
  let pastRetention: string;
  let goneCustomer: string, anonCustomer: string, recentCustomer: string, earlierAnonymised: string;
  let anonPolicy: string;
  let expiredExport: { id: string; key: string };
  let oldUser: string, recentUser: string;
  const emails: Record<string, string> = {};

  beforeAll(async () => {
    tenantId = (await prisma.tenant.create({ data: { name: `Retention ${suffix}`, slug: `ret-${suffix}`, claimRetentionDays: 365 * 10 } })).id;
    staff = (await prisma.user.create({ data: { email: `ret-staff-${suffix}@example.invalid`, passwordHash: "unused" } })).id;
    await prisma.membership.create({ data: { userId: staff, tenantId, role: "TENANT_ADMIN", status: "ACTIVE" } });
    const graceOver = daysAgo(HARD_DELETE_GRACE_DAYS + 1);

    // A claim deleted long enough ago, with a file, a message, a notification and an e-mail record.
    const c1 = await customer("1");
    const old = await claim(c1.id, "old", { deletedAt: graceOver });
    const doc = await storedDocument(old.id, graceOver);
    await prisma.message.create({ data: { tenantId, claimId: old.id, authorType: "AGENT", visibility: "CUSTOMER", body: "Persönliche Nachricht" } });
    await prisma.notification.create({ data: { tenantId, userId: staff, claimId: old.id, type: "X", title: "Hinweis", body: "…" } });
    await prisma.emailEvent.create({ data: { tenantId, claimId: old.id, to: `ret-1-${suffix}@example.invalid`, subject: "s", template: "claim-notification", status: "SENT", idempotencyKey: `ret-old-${suffix}` } });
    oldDeleted = { claimId: old.id, docKey: doc.storageKey, docId: doc.id };

    // A claim deleted only recently: still within the grace period.
    recentDeleted = (await claim(c1.id, "recent", { deletedAt: daysAgo(5) })).id;
    // A closed claim past the tenant's retention.
    pastRetention = (await claim(c1.id, "retention", { closedAt: daysAgo(365 * 11) })).id;
    await storedDocument(pastRetention);

    // Customers: deleted without claims, deleted but still referenced, deleted recently.
    goneCustomer = (await customer("gone", graceOver)).id;
    anonCustomer = (await customer("anon", graceOver)).id;
    anonPolicy = (await prisma.policy.create({ data: { tenantId, customerId: anonCustomer, policyNumber: `POL-${suffix}`, productType: "Hausrat", validFrom: new Date("2020-01-01") } })).id;
    await claim(anonCustomer, "keeps-customer", { status: "MANUAL_REVIEW" });
    // Anonymised in an earlier run, its last claim gone since: must now be removed.
    earlierAnonymised = (await prisma.customer.create({
      data: { tenantId, firstName: "Gelöscht", lastName: "", email: `geloescht-x-${suffix}@deleted.invalid`, deletedAt: graceOver },
    })).id;

    // An expired privacy export with its file.
    const pr = await prisma.privacyRequest.create({ data: { tenantId, requestedById: staff, type: "EXPORT", status: "COMPLETED" } });
    const exportKey = `exports/${tenantId}/${pr.id}.json`;
    await getStorageProvider().putObject({ key: exportKey, body: Buffer.from('{"synthetisch":true}'), contentType: "application/json" });
    const ex = await prisma.dataExport.create({ data: { privacyRequestId: pr.id, storageKey: exportKey, status: "READY", expiresAt: daysAgo(1) } });
    expiredExport = { id: ex.id, key: exportKey };
    recentCustomer = (await customer("recent", daysAgo(3))).id;

    // Accounts deleted long ago and recently.
    oldUser = (await prisma.user.create({ data: { email: `ret-olduser-${suffix}@example.invalid`, passwordHash: "x", firstName: "Otto", lastName: "Alt", deletedAt: graceOver, mfaEnabled: true, mfaSecretEncrypted: "sealed" } })).id;
    await prisma.membership.create({ data: { userId: oldUser, tenantId, role: "CLAIMS_AGENT", status: "ACTIVE" } });
    await prisma.session.create({ data: { userId: oldUser, tokenHash: `ret-${suffix}`, expiresAt: new Date(Date.now() + 3600_000) } });
    recentUser = (await prisma.user.create({ data: { email: `ret-newuser-${suffix}@example.invalid`, passwordHash: "x", deletedAt: daysAgo(2) } })).id;

    // E-mail records: finished and old, finished and recent, still pending and old.
    for (const [key, status, age] of [["oldSent", "SENT", EMAIL_EVENT_RETENTION_DAYS + 1], ["newSent", "SENT", 10], ["oldPending", "PENDING", EMAIL_EVENT_RETENTION_DAYS + 1]] as const) {
      const e = await prisma.emailEvent.create({
        data: { tenantId, to: `ret-mail-${key}-${suffix}@example.invalid`, subject: "s", template: "claim-notification", status, idempotencyKey: `ret-${key}-${suffix}`, createdAt: daysAgo(age) },
      });
      emails[key] = e.id;
    }

    await runRetentionCleanup();
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { OR: [{ tenantId }, { targetId: { in: [oldUser, recentUser] } }] } });
    await prisma.privacyRequest.deleteMany({ where: { tenantId } });
    await prisma.policy.deleteMany({ where: { tenantId } });
    await prisma.emailEvent.deleteMany({ where: { tenantId } });
    await prisma.notification.deleteMany({ where: { tenantId } });
    await prisma.document.deleteMany({ where: { tenantId } });
    await prisma.claim.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.membership.deleteMany({ where: { tenantId } });
    await prisma.session.deleteMany({ where: { userId: { in: [oldUser, recentUser, staff] } } });
    await prisma.user.deleteMany({ where: { id: { in: [oldUser, recentUser, staff] } } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("removes a claim deleted longer ago than the grace period, with everything attached", async () => {
    expect(await prisma.claim.count({ where: { id: oldDeleted.claimId } })).toBe(0);
    expect(await prisma.document.count({ where: { id: oldDeleted.docId } })).toBe(0);
    expect(await fileExists(oldDeleted.docKey)).toBe(false);
    expect(await prisma.message.count({ where: { claimId: oldDeleted.claimId } })).toBe(0);
    expect(await prisma.notification.count({ where: { claimId: oldDeleted.claimId } })).toBe(0);
    expect(await prisma.emailEvent.count({ where: { claimId: oldDeleted.claimId } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { tenantId, action: "DATA_DELETED", targetId: oldDeleted.claimId } })).toBe(1);
  });

  it("keeps a claim deleted only recently (grace period)", async () => {
    expect(await prisma.claim.count({ where: { id: recentDeleted } })).toBe(1);
  });

  it("soft-deletes a closed claim past retention together with its documents", async () => {
    const c = await prisma.claim.findUniqueOrThrow({ where: { id: pastRetention }, include: { documents: true } });
    expect(c.deletedAt).not.toBeNull();
    expect(c.documents.every((d) => d.deletedAt !== null)).toBe(true);
  });

  it("removes a deleted customer without claims and anonymises one that claims still refer to", async () => {
    expect(await prisma.customer.count({ where: { id: goneCustomer } })).toBe(0);
    const anon = await prisma.customer.findUniqueOrThrow({ where: { id: anonCustomer } });
    expect(anon).toMatchObject({ firstName: "Gelöscht", lastName: "", phone: null, addressLine: null, postalCode: null, city: null, country: null });
    expect(anon.email).toMatch(/@deleted\.invalid$/);
    expect(JSON.stringify(anon)).not.toMatch(/Rosa|Retention|Musterweg|\+41|8001|Zürich/);
    expect(await prisma.policy.count({ where: { id: anonPolicy } })).toBe(0);
    expect(await prisma.customer.count({ where: { id: earlierAnonymised } })).toBe(0);
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: recentCustomer } })).firstName).toBe("Rosa");
  });

  it("anonymises an account deleted longer ago than the grace period, not a recent one", async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: oldUser } });
    expect(u).toMatchObject({ firstName: null, lastName: null, mfaEnabled: false, mfaSecretEncrypted: null });
    expect(u.email).toMatch(/@deleted\.invalid$/);
    expect(await prisma.session.count({ where: { userId: oldUser } })).toBe(0);
    expect((await prisma.membership.findFirstOrThrow({ where: { userId: oldUser } })).status).toBe("DISABLED");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: recentUser } })).email).toContain("ret-newuser");
  });

  it("expires e-mail records after 90 days whatever their status, keeps recent ones", async () => {
    expect(await prisma.emailEvent.count({ where: { id: emails.oldSent } })).toBe(0);
    expect(await prisma.emailEvent.count({ where: { id: emails.oldPending } })).toBe(0);
    expect(await prisma.emailEvent.count({ where: { id: emails.newSent } })).toBe(1);
  });

  it("removes the file of an expired privacy export", async () => {
    expect(await fileExists(expiredExport.key)).toBe(false);
    expect(await prisma.dataExport.findUniqueOrThrow({ where: { id: expiredExport.id } })).toMatchObject({ storageKey: null, status: "EXPIRED" });
  });

  it("is idempotent: a second run changes nothing more", async () => {
    const before = await prisma.auditLog.count({ where: { tenantId, action: "DATA_DELETED" } });
    await runRetentionCleanup();
    expect(await prisma.auditLog.count({ where: { tenantId, action: "DATA_DELETED" } })).toBe(before);
  });

  describe("privacy requests feed the same path", () => {
    it("refuses to delete a person while one of their claims is still being handled", async () => {
      const p = await customer("open");
      const c = await claim(p.id, "open", { status: "MANUAL_REVIEW" });
      const result = await createDeletionRequest(tenantId, staff, "CUSTOMER", p.id);
      expect(result).toMatchObject({ status: "BLOCKED" });
      expect((await prisma.customer.findUniqueOrThrow({ where: { id: p.id } })).deletedAt).toBeNull();
      expect((await prisma.claim.findUniqueOrThrow({ where: { id: c.id } })).deletedAt).toBeNull();
    });

    it("deleting a person hides their closed claims and documents at once", async () => {
      const p = await customer("privacy");
      const c = await claim(p.id, "privacy");
      const d = await storedDocument(c.id);
      await createDeletionRequest(tenantId, staff, "CUSTOMER", p.id);
      expect((await prisma.claim.findUniqueOrThrow({ where: { id: c.id } })).deletedAt).not.toBeNull();
      expect((await prisma.document.findUniqueOrThrow({ where: { id: d.id } })).deletedAt).not.toBeNull();
    });

    it("deleting a person ends their portal login, and deletes the account unless it serves another insurer", async () => {
      const other = (await prisma.tenant.create({ data: { name: `Retention other ${suffix}`, slug: `ret-o-${suffix}` } })).id;
      const login = async (n: string, alsoElsewhere: boolean) => {
        const u = await prisma.user.create({ data: { email: `ret-portal-${n}-${suffix}@example.invalid`, passwordHash: "unused" } });
        await prisma.membership.create({ data: { userId: u.id, tenantId, role: "CUSTOMER", status: "ACTIVE" } });
        if (alsoElsewhere) await prisma.membership.create({ data: { userId: u.id, tenantId: other, role: "CUSTOMER", status: "ACTIVE" } });
        const p = await prisma.customer.create({ data: { tenantId, userId: u.id, firstName: "Paula", lastName: "Portal", email: u.email } });
        return { userId: u.id, customerId: p.id };
      };
      const only = await login("only", false);
      const both = await login("both", true);
      try {
        await createDeletionRequest(tenantId, staff, "CUSTOMER", only.customerId);
        await createDeletionRequest(tenantId, staff, "CUSTOMER", both.customerId);
        expect((await prisma.membership.findFirstOrThrow({ where: { userId: only.userId, tenantId } })).status).toBe("DISABLED");
        expect((await prisma.user.findUniqueOrThrow({ where: { id: only.userId } })).deletedAt).not.toBeNull();
        expect((await prisma.membership.findFirstOrThrow({ where: { userId: both.userId, tenantId } })).status).toBe("DISABLED");
        expect((await prisma.membership.findFirstOrThrow({ where: { userId: both.userId, tenantId: other } })).status).toBe("ACTIVE");
        expect((await prisma.user.findUniqueOrThrow({ where: { id: both.userId } })).deletedAt).toBeNull();
      } finally {
        await prisma.membership.deleteMany({ where: { userId: { in: [only.userId, both.userId] } } });
        await prisma.customer.deleteMany({ where: { userId: { in: [only.userId, both.userId] } } });
        await prisma.user.deleteMany({ where: { id: { in: [only.userId, both.userId] } } });
        await prisma.tenant.delete({ where: { id: other } });
      }
    });

    it("deleting a claim hides its documents at once", async () => {
      const p = await customer("privacy2");
      const c = await claim(p.id, "privacy2");
      const d = await storedDocument(c.id);
      await createDeletionRequest(tenantId, staff, "CLAIM", c.id);
      expect((await prisma.document.findUniqueOrThrow({ where: { id: d.id } })).deletedAt).not.toBeNull();
    });
  });
});
