import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  createExportRequest,
  createDeletionRequest,
  getPrivacyRequestStatus,
  PrivacyTargetNotFoundError,
  PrivacyRequestRefusedError,
} from "@/services/privacy-service";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Privacy Center mechanics: export requests, deletion of claims, customers,
 * documents and one's own account, always inside the caller's tenant, with
 * the retention block for open claims and the last-admin guard (S15).
 * Synthetic records only.
 */
describe("Privacy service (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const tenants: string[] = [];
  const users: string[] = [];
  let a: string, b: string, adminA: string, adminB: string;

  async function user(label: string) {
    const u = await prisma.user.create({ data: { email: `priv-${label}-${suffix}@example.invalid`, passwordHash: "unused" } });
    users.push(u.id);
    return u.id;
  }
  async function claim(tenantId: string, status: "MANUAL_REVIEW" | "CLOSED", n: string) {
    const customer = await prisma.customer.create({ data: { tenantId, firstName: "Dora", lastName: `Daten${n}`, email: `priv-c${n}-${suffix}@example.invalid` } });
    const c = await prisma.claim.create({
      data: { tenantId, customerId: customer.id, claimNumber: `PRIV-${suffix}-${n}`, claimType: "Hausrat", incidentDate: new Date("2026-03-01"), description: "Synthetisch.", status },
    });
    return { claimId: c.id, customerId: customer.id };
  }

  beforeAll(async () => {
    a = (await prisma.tenant.create({ data: { name: `Privacy A ${suffix}`, slug: `priv-a-${suffix}` } })).id;
    b = (await prisma.tenant.create({ data: { name: `Privacy B ${suffix}`, slug: `priv-b-${suffix}` } })).id;
    tenants.push(a, b);
    adminA = await user("admina");
    adminB = await user("adminb");
    await prisma.membership.create({ data: { userId: adminA, tenantId: a, role: "TENANT_ADMIN", status: "ACTIVE" } });
    await prisma.membership.create({ data: { userId: adminB, tenantId: b, role: "TENANT_ADMIN", status: "ACTIVE" } });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.dataDeletionRequest.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.privacyRequest.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.document.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.membership.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("records an export request and audits it; another tenant cannot read its status", async () => {
    const request = await createExportRequest(a, adminA);
    expect(request).toMatchObject({ tenantId: a, type: "EXPORT", status: "PENDING" });
    expect(await prisma.auditLog.count({ where: { tenantId: a, action: "PRIVACY_REQUEST_CREATED", targetId: request.id } })).toBe(1);
    expect((await getPrivacyRequestStatus(a, request.id))?.id).toBe(request.id);
    expect(await getPrivacyRequestStatus(b, request.id)).toBeNull();
  });

  it("keeps an open claim (retention) and records why", async () => {
    const { claimId } = await claim(a, "MANUAL_REVIEW", "open");
    const result = await createDeletionRequest(a, adminA, "CLAIM", claimId);
    expect(result).toMatchObject({ status: "BLOCKED", blockedReason: expect.stringMatching(/nicht abgeschlossen/) });
    expect((await prisma.claim.findUniqueOrThrow({ where: { id: claimId } })).deletedAt).toBeNull();
  });

  it("deletes a closed claim, completes the request and audits it", async () => {
    const { claimId } = await claim(a, "CLOSED", "closed");
    const request = await createDeletionRequest(a, adminA, "CLAIM", claimId);
    expect((await prisma.claim.findUniqueOrThrow({ where: { id: claimId } })).deletedAt).not.toBeNull();
    expect((await prisma.dataDeletionRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("COMPLETED");
    expect(await prisma.auditLog.count({ where: { tenantId: a, action: "DATA_DELETED", targetId: claimId } })).toBe(1);
    // Deleting it again finds nothing: deleted records are out of reach.
    await expect(createDeletionRequest(a, adminA, "CLAIM", claimId)).rejects.toBeInstanceOf(PrivacyTargetNotFoundError);
  });

  it("deletes a customer and a document of the tenant", async () => {
    const { claimId, customerId } = await claim(a, "CLOSED", "cust");
    const doc = await prisma.document.create({
      data: {
        tenantId: a,
        claimId,
        storageKey: `claims/${a}/${claimId}/${crypto.randomUUID()}`,
        originalFilename: "beleg.pdf",
        sanitizedFilename: "beleg.pdf",
        mimeType: "application/pdf",
        size: 10,
        checksumSha256: crypto.randomUUID(),
        scanStatus: "CLEAN",
      },
    });
    await createDeletionRequest(a, adminA, "DOCUMENT", doc.id);
    await createDeletionRequest(a, adminA, "CUSTOMER", customerId);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).deletedAt).not.toBeNull();
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).deletedAt).not.toBeNull();
  });

  it("never reaches another tenant's records, whatever the type", async () => {
    const { claimId, customerId } = await claim(b, "CLOSED", "foreign");
    for (const [type, id] of [["CLAIM", claimId], ["CUSTOMER", customerId], ["ACCOUNT", adminB]] as const) {
      await expect(createDeletionRequest(a, adminA, type, id), type).rejects.toBeInstanceOf(PrivacyTargetNotFoundError);
    }
    expect((await prisma.claim.findUniqueOrThrow({ where: { id: claimId } })).deletedAt).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: adminB } })).deletedAt).toBeNull();
  });

  it("refuses to delete the account of a tenant's last active admin (S15)", async () => {
    await expect(createDeletionRequest(a, adminA, "ACCOUNT", adminA)).rejects.toBeInstanceOf(PrivacyRequestRefusedError);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: adminA } })).deletedAt).toBeNull();
  });

  it("deletes one's own account once another admin exists", async () => {
    const second = await user("second");
    await prisma.membership.create({ data: { userId: second, tenantId: a, role: "TENANT_ADMIN", status: "ACTIVE" } });
    await createDeletionRequest(a, second, "ACCOUNT", second);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: second } })).deletedAt).not.toBeNull();
    // The deleted account no longer counts as an admin: adminA is the last one again.
    await expect(createDeletionRequest(a, adminA, "ACCOUNT", adminA)).rejects.toBeInstanceOf(PrivacyRequestRefusedError);
  });

  it("lets a non-admin member delete their own account", async () => {
    const agent = await user("agent");
    await prisma.membership.create({ data: { userId: agent, tenantId: a, role: "CLAIMS_AGENT", status: "ACTIVE" } });
    await createDeletionRequest(a, agent, "ACCOUNT", agent);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: agent } })).deletedAt).not.toBeNull();
  });
  it("keeps one admin when two admins delete their accounts at the same moment", async () => {
    const t = (await prisma.tenant.create({ data: { name: `Privacy Race ${suffix}`, slug: `priv-race-${suffix}` } })).id;
    tenants.push(t);
    const [x, y] = [await user("racex"), await user("racey")];
    for (const u of [x, y]) await prisma.membership.create({ data: { userId: u, tenantId: t, role: "TENANT_ADMIN", status: "ACTIVE" } });
    const results = await Promise.allSettled([createDeletionRequest(t, x, "ACCOUNT", x), createDeletionRequest(t, y, "ACCOUNT", y)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected" && r.reason instanceof PrivacyRequestRefusedError)).toHaveLength(1);
    expect(await prisma.user.count({ where: { id: { in: [x, y] }, deletedAt: null } })).toBe(1);
  });

  it("does not let a suspended tenant block deleting one's account", async () => {
    const t = (await prisma.tenant.create({ data: { name: `Privacy Susp ${suffix}`, slug: `priv-susp-${suffix}`, status: "SUSPENDED" } })).id;
    tenants.push(t);
    const u = await user("suspadmin");
    await prisma.membership.create({ data: { userId: u, tenantId: t, role: "TENANT_ADMIN", status: "ACTIVE" } });
    await prisma.membership.create({ data: { userId: u, tenantId: b, role: "CLAIMS_AGENT", status: "ACTIVE" } });
    await createDeletionRequest(b, u, "ACCOUNT", u);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u } })).deletedAt).not.toBeNull();
  });
});
