/**
 * Creates the demo tenant with synthetic claims for product demonstrations
 * (docs/sales/DEMO.md). Needs a running worker (npm run worker) and
 * AI_PROVIDER=mock; refuses in production and where real data is allowed.
 *
 * Run: npm run demo:scenario
 * Set SEED_USER_PASSWORD to choose the password of the demo accounts.
 */
import { runDemoScenario } from "@/demo/scenario";
import { prisma } from "@/lib/prisma";
import { closeAllQueues } from "@/jobs/queue";

async function main() {
  const summary = await runDemoScenario({ password: process.env.SEED_USER_PASSWORD || undefined, log: (line) => console.log(line) });

  console.log(`\nDemo-Mandant: ${summary.tenantSlug}${summary.created ? " (neu angelegt)" : " (bestand bereits)"}`);
  console.log("Zugänge (nur Demo, synthetisch):");
  for (const c of summary.credentials) {
    console.log(`  ${c.role.padEnd(13)} ${c.email} / ${c.password ?? "(bestand bereits – Passwort unverändert)"}`);
  }
  console.log("\nFälle:");
  for (const c of summary.claims) {
    console.log(`  ${c.claimNumber}  Status ${c.status.padEnd(17)} KI-Vorschlag ${String(c.aiAction).padEnd(24)} Entscheid ${c.humanDecision && c.humanDecision !== "PENDING" ? c.humanDecision : "offen"}`);
    console.log(`      ${c.shows}${c.findings.length ? ` · Hinweise: ${c.findings.join(", ")}` : ""}`);
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeAllQueues();
    await prisma.$disconnect();
    // Shared Redis connections (rate limits, queues) would keep the process alive.
    process.exit(process.exitCode ?? 0);
  });
