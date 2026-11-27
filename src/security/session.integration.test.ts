import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";

/**
 * S7 (docs/SECURITY_AUDIT.md): sessions end after SESSION_IDLE_MINUTES
 * without a request, and lastSeenAt is refreshed at most once a minute.
 * The request's cookie is supplied through a mocked next/headers.
 */
let cookieToken = "";
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name === "claimai_session" && cookieToken ? { value: cookieToken } : undefined) }),
}));

const { prisma } = await import("@/lib/prisma");
const { createSession, getCurrentSession } = await import("@/security/session");
const { config } = await import("@/lib/config");

describe("Session idle timeout (integration)", () => {
  let userId: string;

  beforeAll(async () => {
    userId = (await prisma.user.create({ data: { email: `idle-${crypto.randomUUID().slice(0, 8)}@example.invalid`, passwordHash: "unused" } })).id;
  });

  afterAll(async () => {
    await prisma.session.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  async function sessionSeen(minutesAgo: number) {
    const { token } = await createSession({ userId, mfaVerified: false });
    cookieToken = token;
    const lastSeenAt = new Date(Date.now() - minutesAgo * 60_000);
    const row = await prisma.session.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });
    await prisma.session.update({ where: { id: row.id }, data: { lastSeenAt } });
    return { id: row.id, lastSeenAt };
  }

  it("ends a session left idle longer than SESSION_IDLE_MINUTES", async () => {
    await sessionSeen(config.SESSION_IDLE_MINUTES + 1);
    expect(await getCurrentSession()).toBeNull();
  });

  it("keeps an active session and refreshes lastSeenAt", async () => {
    const { id, lastSeenAt } = await sessionSeen(Math.max(2, config.SESSION_IDLE_MINUTES - 5));
    expect((await getCurrentSession())?.userId).toBe(userId);
    const after = await prisma.session.findUniqueOrThrow({ where: { id } });
    expect(after.lastSeenAt.getTime()).toBeGreaterThan(lastSeenAt.getTime());
  });

  it("does not write on every request", async () => {
    const { id, lastSeenAt } = await sessionSeen(0.25);
    expect((await getCurrentSession())?.userId).toBe(userId);
    expect((await prisma.session.findUniqueOrThrow({ where: { id } })).lastSeenAt).toEqual(lastSeenAt);
  });
  it("ends a revoked or expired session, and every session of a deleted account", async () => {
    const revoked = await sessionSeen(0);
    await prisma.session.update({ where: { id: revoked.id }, data: { revokedAt: new Date() } });
    expect(await getCurrentSession()).toBeNull();

    const expired = await sessionSeen(0);
    await prisma.session.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await getCurrentSession()).toBeNull();

    await sessionSeen(0);
    expect((await getCurrentSession())?.userId).toBe(userId);
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });
    try {
      expect(await getCurrentSession()).toBeNull();
    } finally {
      await prisma.user.update({ where: { id: userId }, data: { deletedAt: null } });
    }
  });
});
