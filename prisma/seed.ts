/**
 * Development/demo seed (spec §61, §198). Creates one demo tenant with
 * synthetic users and claims — never real personal data. Passwords come
 * from environment variables; nothing is hardcoded to a common default.
 *
 * Run: npm run db:seed
 */
import { PrismaClient } from "@prisma/client";
import { hash } from "@node-rs/argon2";
import crypto from "node:crypto";

const prisma = new PrismaClient();

function randomPassword(): string {
  return crypto.randomBytes(12).toString("base64url") + "!Aa1";
}

/**
 * Creates the user if it doesn't exist yet. Never overwrites an existing
 * password on re-seed — `created: false` tells the caller the printed
 * password is not the one actually stored, so callers must not present a
 * fabricated credential for an already-existing account.
 */
async function upsertUser(email: string, password: string, firstName: string, lastName: string) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return { user: existing, created: false as const };

  const passwordHash = await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 });
  const user = await prisma.user.create({
    data: { email, passwordHash, firstName, lastName, emailVerifiedAt: new Date() },
  });
  return { user, created: true as const };
}

async function main() {
  console.log("Seeding ClaimAI development data...\n");

  // --- Super admin bootstrap (spec §178) -------------------------------
  const superAdminEmail = process.env.BOOTSTRAP_SUPER_ADMIN_EMAIL;
  const superAdminPassword = process.env.BOOTSTRAP_SUPER_ADMIN_PASSWORD;
  if (superAdminEmail && superAdminPassword) {
    const { user: admin, created } = await upsertUser(superAdminEmail, superAdminPassword, "Super", "Admin");
    await prisma.user.update({ where: { id: admin.id }, data: { globalRole: "SUPER_ADMIN" } });
    console.log(
      created
        ? `Super admin created: ${superAdminEmail} (password from BOOTSTRAP_SUPER_ADMIN_PASSWORD)`
        : `Super admin already existed: ${superAdminEmail} (existing password unchanged)`,
    );
  } else {
    console.log("Skipping super admin bootstrap — set BOOTSTRAP_SUPER_ADMIN_EMAIL/PASSWORD in .env to create one.");
  }

  // Synthetic demo tenant/users/claims are never created in production
  // (spec §111, §193): production starts empty except for the bootstrapped
  // super admin above.
  if (process.env.APP_ENV === "production") {
    console.log("APP_ENV=production: skipping demo tenant and synthetic claims.");
    return;
  }

  // --- Demo tenant ------------------------------------------------------
  const tenant = await prisma.tenant.upsert({
    where: { slug: "demo-insurance" },
    create: {
      name: "Demo Insurance AG",
      slug: "demo-insurance",
      claimsEmail: process.env.TEST_RECIPIENT || "claims-demo@example.invalid",
      supportEmail: "support@example.invalid",
      dataRegion: "CH",
    },
    update: {},
  });

  const demoUsers: { email: string; role: "TENANT_ADMIN" | "MANAGER" | "CLAIMS_AGENT" | "AUDITOR" | "VIEWER"; first: string; last: string }[] = [
    { email: "tenantadmin@demo.local", role: "TENANT_ADMIN", first: "Anna", last: "Admin" },
    { email: "manager@demo.local", role: "MANAGER", first: "Marco", last: "Manager" },
    { email: "agent@demo.local", role: "CLAIMS_AGENT", first: "Aline", last: "Agent" },
    { email: "auditor@demo.local", role: "AUDITOR", first: "Aurel", last: "Auditor" },
  ];

  const passwordSeed = process.env.SEED_USER_PASSWORD;
  const createdCredentials: { email: string; password: string | null }[] = [];

  for (const u of demoUsers) {
    const password = passwordSeed || randomPassword();
    const { user, created } = await upsertUser(u.email, password, u.first, u.last);
    await prisma.membership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId: tenant.id } },
      create: { userId: user.id, tenantId: tenant.id, role: u.role },
      update: { role: u.role },
    });
    createdCredentials.push({ email: u.email, password: created ? password : null });
  }

  // --- Synthetic customer + claims ---------------------------------------
  const customer = await prisma.customer.upsert({
    where: { id: "00000000-0000-0000-0000-000000000001" },
    create: {
      id: "00000000-0000-0000-0000-000000000001",
      tenantId: tenant.id,
      firstName: "Sandra",
      lastName: "Muster",
      email: "sandra.muster@example.invalid",
      phone: "+41 79 000 00 00",
      city: "Zürich",
      country: "CH",
    },
    update: {},
  });

  const existingClaims = await prisma.claim.count({ where: { tenantId: tenant.id } });
  if (existingClaims === 0) {
    const samples = [
      { claimType: "Fahrzeug", description: "Auffahrunfall auf der Autobahn A1, Blechschaden am Heck. (Synthetische Testdaten)", amountCents: 350000, status: "MANUAL_REVIEW" as const },
      { claimType: "Hausrat", description: "Wasserschaden nach Rohrbruch in der Küche. (Synthetische Testdaten)", amountCents: 850000, status: "AI_REVIEW" as const },
      { claimType: "Reise", description: "Verspätetes Gepäck bei Rückflug aus Lissabon. (Synthetische Testdaten)", amountCents: 45000, status: "CLOSED" as const },
    ];

    let seq = 1;
    for (const sample of samples) {
      await prisma.claim.create({
        data: {
          tenantId: tenant.id,
          claimNumber: `CL-2026-${String(seq).padStart(6, "0")}`,
          customerId: customer.id,
          claimType: sample.claimType,
          description: sample.description,
          amountCents: sample.amountCents,
          incidentDate: new Date(),
          status: sample.status,
          closedAt: sample.status === "CLOSED" ? new Date() : null,
        },
      });
      seq++;
    }
    await prisma.claimNumberCounter.upsert({ where: { year: 2026 }, create: { year: 2026, counter: seq - 1 }, update: { counter: seq - 1 } });
  }

  console.log("\nDemo tenant: Demo Insurance AG (slug: demo-insurance)");
  console.log("Demo user credentials (development only):");
  for (const c of createdCredentials) {
    console.log(c.password ? `  ${c.email} / ${c.password}` : `  ${c.email} / (already existed — password unchanged)`);
  }
  console.log("\nSet SEED_USER_PASSWORD in .env before seeding to choose your own password for all demo users.");
  console.log("Done.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
