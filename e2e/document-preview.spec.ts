import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { clientForUser } from "./helpers";
import { makeTextPdf } from "../src/ai/benchmark/pdf";

/**
 * F4: document preview (?preview=1). Same access rules as a download —
 * tenant, claim, a policyholder's own claim only, released by the malware
 * scan — and safe delivery: PDFs and photos inline with nosniff, photos
 * additionally sandboxed, everything else stays a download. Synthetic files.
 */
const prisma = new PrismaClient();
const suffix = crypto.randomUUID().slice(0, 8);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

type Role = "TENANT_ADMIN" | "VIEWER" | "CUSTOMER";
const created = { tenants: [] as string[], users: [] as string[] };

async function tenant(label: string) {
  const t = await prisma.tenant.create({ data: { name: `E2E Preview ${label} ${suffix}`, slug: `e2e-preview-${label}-${suffix}` } });
  created.tenants.push(t.id);
  return t.id;
}
async function member(tenantId: string, role: Role, label: string) {
  const u = await prisma.user.create({
    data: { email: `e2e-preview-${label}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
  });
  created.users.push(u.id);
  await prisma.membership.create({ data: { userId: u.id, tenantId, role, status: "ACTIVE" } });
  return u.id;
}
async function claim(tenantId: string, customerUserId: string | null, n: number) {
  const customer = await prisma.customer.create({
    data: { tenantId, userId: customerUserId, firstName: "Vera", lastName: `Vorschau${n}`, email: `e2e-preview-c${n}-${suffix}@example.invalid` },
  });
  return prisma.claim.create({
    data: {
      tenantId,
      claimNumber: `E2E-PREV-${suffix}-${n}`,
      customerId: customer.id,
      claimType: "Haushalt",
      incidentDate: new Date("2026-05-02"),
      description: "Synthetischer Fall für die Dokumentvorschau.",
      status: "MANUAL_REVIEW",
    },
  });
}

let A: string, B: string;
let admin: string, viewer: string, owner: string, otherCustomer: string, adminB: string;
let claimA: { id: string }, claimA2: { id: string }, claimB: { id: string };
let pngId: string, pdfId: string;

test.beforeAll(async ({ baseURL }) => {
  A = await tenant("a");
  B = await tenant("b");
  admin = await member(A, "TENANT_ADMIN", "admin");
  viewer = await member(A, "VIEWER", "viewer");
  owner = await member(A, "CUSTOMER", "owner");
  otherCustomer = await member(A, "CUSTOMER", "other");
  adminB = await member(B, "TENANT_ADMIN", "adminb");
  claimA = await claim(A, owner, 1);
  claimA2 = await claim(A, otherCustomer, 2);
  claimB = await claim(B, null, 3);

  const api = await clientForUser(baseURL, prisma, admin);
  const upload = await api.post(`/api/v1/claims/${claimA.id}/documents`, {
    multipart: {
      files: { name: "foto.png", mimeType: "image/png", buffer: PNG },
    },
  });
  expect(upload.ok()).toBeTruthy();
  const pdfUpload = await api.post(`/api/v1/claims/${claimA.id}/documents`, {
    multipart: { files: { name: "rechnung.pdf", mimeType: "application/pdf", buffer: makeTextPdf(["Rechnung", "Total CHF 120.00"]) } },
  });
  expect(pdfUpload.ok()).toBeTruthy();

  // The worker scans the uploads; only CLEAN documents can be opened.
  await expect
    .poll(async () => prisma.document.count({ where: { claimId: claimA.id, scanStatus: "CLEAN" } }), { timeout: 30_000 })
    .toBe(2);
  pngId = (await prisma.document.findFirstOrThrow({ where: { claimId: claimA.id, mimeType: "image/png" } })).id;
  pdfId = (await prisma.document.findFirstOrThrow({ where: { claimId: claimA.id, mimeType: "application/pdf" } })).id;
});

test.afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.document.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.claim.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.customer.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.session.deleteMany({ where: { userId: { in: created.users } } });
  await prisma.membership.deleteMany({ where: { userId: { in: created.users } } });
  await prisma.user.deleteMany({ where: { id: { in: created.users } } });
  await prisma.tenant.deleteMany({ where: { id: { in: created.tenants } } });
  await prisma.$disconnect();
});

const preview = (claimId: string, docId: string) => `/api/v1/claims/${claimId}/documents/${docId}/download?preview=1`;

test("a photo opens inline, sandboxed and without content sniffing", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, admin);
  const res = await api.get(preview(claimA.id, pngId));
  expect(res.status()).toBe(200);
  const h = res.headers();
  expect(h["content-type"]).toBe("image/png");
  expect(h["content-disposition"]).toMatch(/^inline;/);
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["content-security-policy"]).toContain("sandbox");
  expect(h["cache-control"]).toContain("no-store");
  expect(Buffer.from(await res.body()).equals(PNG)).toBe(true);
});

test("a PDF opens inline; without ?preview=1 it is a download", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, admin);
  const inline = await api.get(preview(claimA.id, pdfId));
  expect(inline.status()).toBe(200);
  expect(inline.headers()["content-type"]).toBe("application/pdf");
  expect(inline.headers()["content-disposition"]).toMatch(/^inline;/);
  const download = await api.get(`/api/v1/claims/${claimA.id}/documents/${pdfId}/download`);
  expect(download.headers()["content-disposition"]).toMatch(/^attachment;/);
});

test("the view is audited as a preview", async () => {
  const entry = await prisma.auditLog.findFirst({ where: { tenantId: A, action: "DOCUMENT_DOWNLOADED", targetId: pngId, actorUserId: admin } });
  expect(entry?.metadata).toMatchObject({ preview: true, claimId: claimA.id });
});

test("read-only staff and the claim's own policyholder may preview", async ({ baseURL }) => {
  for (const user of [viewer, owner]) {
    const res = await (await clientForUser(baseURL, prisma, user)).get(preview(claimA.id, pngId));
    expect(res.status()).toBe(200);
  }
});

test("another policyholder, another claim and another tenant cannot", async ({ baseURL }) => {
  // Another policyholder of the same insurer.
  expect((await (await clientForUser(baseURL, prisma, otherCustomer)).get(preview(claimA.id, pngId))).status()).toBe(403);
  // The document addressed through another claim of the same tenant.
  expect((await (await clientForUser(baseURL, prisma, admin)).get(preview(claimA2.id, pngId))).status()).toBe(403);
  // Another insurer, with the right ids and with its own claim id.
  const foreign = await clientForUser(baseURL, prisma, adminB);
  expect((await foreign.get(preview(claimA.id, pngId))).status()).toBe(403);
  expect((await foreign.get(preview(claimB.id, pngId))).status()).toBe(403);
  // No session at all.
  const anon = await (await import("@playwright/test")).request.newContext({ baseURL });
  expect((await anon.get(preview(claimA.id, pngId))).status()).toBe(401);
});

test("a document the malware scan has not released cannot be previewed", async ({ baseURL }) => {
  const pending = await prisma.document.create({
    data: {
      tenantId: A,
      claimId: claimA.id,
      storageKey: `claims/${A}/${claimA.id}/${crypto.randomUUID()}`,
      originalFilename: "ungeprueft.pdf",
      sanitizedFilename: "ungeprueft.pdf",
      mimeType: "application/pdf",
      size: 10,
      checksumSha256: crypto.randomUUID(),
      scanStatus: "UPLOADED",
    },
  });
  const res = await (await clientForUser(baseURL, prisma, admin)).get(preview(claimA.id, pending.id));
  expect(res.status()).toBe(403);
});
