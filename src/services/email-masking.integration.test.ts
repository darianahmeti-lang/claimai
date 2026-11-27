import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { processEmailSendJob } from "@/services/email-service";
import { MockEmailProvider } from "@/emails/mock-provider";
import { closeAllQueues } from "@/jobs/queue";

/**
 * A failed send: the mail server's reply names the recipient. Neither the
 * e-mail record, the audit entry nor the error handed to the queue (which the
 * worker logs and BullMQ stores as the job's failure reason) carries the full
 * address. Synthetic records only.
 */
describe("E-mail failures are stored and logged masked (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const address = `rita.rueckfrage.${suffix}@example.ch`;
  let tenantId: string, claimId: string;

  beforeAll(async () => {
    tenantId = (await prisma.tenant.create({ data: { name: `Mask ${suffix}`, slug: `mask-${suffix}` } })).id;
    const customer = await prisma.customer.create({ data: { tenantId, firstName: "Rita", lastName: "Rückfrage", email: address } });
    claimId = (await prisma.claim.create({
      data: { tenantId, customerId: customer.id, claimNumber: `MASK-${suffix}`, claimType: "Hausrat", incidentDate: new Date("2026-01-01"), description: "Synthetisch." },
    })).id;
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.emailEvent.deleteMany({ where: { tenantId } });
    await prisma.claim.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("masks the recipient in the record, the audit entry and the error for the queue", async () => {
    const event = await prisma.emailEvent.create({
      data: { tenantId, claimId, to: address, subject: "s", template: "claim-notification", idempotencyKey: `mask-${suffix}` },
    });
    const spy = vi.spyOn(MockEmailProvider.prototype, "send").mockRejectedValueOnce(new Error(`550 5.1.1 <${address}>: Recipient address rejected`));
    let thrown: unknown;
    try {
      await processEmailSendJob(event.id);
    } catch (err) {
      thrown = err;
    } finally {
      spy.mockRestore();
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain("r***@example.ch");
    expect((thrown as Error).message).not.toContain(address);

    const stored = await prisma.emailEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(stored.status).toBe("RETRYING");
    expect(stored.lastError).not.toContain(address);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: "EMAIL_FAILED", targetId: event.id } });
    expect(JSON.stringify(audit.metadata)).not.toContain(address);
  });
});
