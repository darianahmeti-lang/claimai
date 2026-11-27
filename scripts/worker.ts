import { startWorkers } from "@/jobs/worker-entry";
import { Queue } from "bullmq";
import { getRedisConnection, QUEUE_NAMES } from "@/jobs/queue";
import { logger } from "@/lib/logger";
import { config } from "@/lib/config";

async function scheduleRetentionCron() {
  const queue = new Queue(QUEUE_NAMES.retentionCleanup, { connection: getRedisConnection(), prefix: config.QUEUE_PREFIX });
  // 03:00 UTC daily. upsertJobScheduler is idempotent, safe to call on every worker boot.
  await queue.upsertJobScheduler("retention-cleanup-daily", { pattern: "0 3 * * *" }, { name: "daily", data: {} });
}

async function main() {
  startWorkers();
  await scheduleRetentionCron();
  logger.info("Worker process ready");
}

main().catch((err) => {
  console.error("Worker process failed to start", err);
  process.exit(1);
});

process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));
