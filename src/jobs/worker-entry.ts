import { Worker } from "bullmq";
import { logger } from "@/lib/logger";
import { getRedisConnection, QUEUE_NAMES } from "@/jobs/queue";
import { handleDocumentScan } from "@/jobs/handlers/document-scan";
import { handleDocumentExtract } from "@/jobs/handlers/document-extract";
import { handleClaimAnalyze } from "@/jobs/handlers/claim-analyze";
import { processEmailSendJob } from "@/services/email-service";
import { runRetentionCleanup } from "@/jobs/handlers/retention-cleanup";
import { handleExportGenerate } from "@/jobs/handlers/export-generate";
import { handleWebhookDeliver } from "@/jobs/handlers/webhook-deliver";
import { maskEmailsInText } from "@/lib/privacy";
import { config } from "@/lib/config";

/**
 * Standalone background worker process (spec §48, §124). Run separately
 * from the Next.js web process: `npm run worker`. In docker-compose this is
 * its own service so slow/AI/email work never competes with web request
 * latency.
 */
export function startWorkers() {
  const connection = getRedisConnection();

  const workers = [
    new Worker(QUEUE_NAMES.documentScan, (job) => handleDocumentScan(job.data), { connection, prefix: config.QUEUE_PREFIX, concurrency: 5 }),
    new Worker(QUEUE_NAMES.documentExtract, (job) => handleDocumentExtract(job.data), { connection, prefix: config.QUEUE_PREFIX, concurrency: 5 }),
    new Worker(QUEUE_NAMES.claimAnalyze, (job) => handleClaimAnalyze(job.data), { connection, prefix: config.QUEUE_PREFIX, concurrency: 3 }),
    new Worker(QUEUE_NAMES.emailSend, (job) => processEmailSendJob(job.data.emailEventId), { connection, prefix: config.QUEUE_PREFIX, concurrency: 5 }),
    new Worker(QUEUE_NAMES.retentionCleanup, () => runRetentionCleanup(), { connection, prefix: config.QUEUE_PREFIX, concurrency: 1 }),
    new Worker(QUEUE_NAMES.exportGenerate, (job) => handleExportGenerate(job.data), { connection, prefix: config.QUEUE_PREFIX, concurrency: 2 }),
    new Worker(
      QUEUE_NAMES.webhookDeliver,
      (job) => handleWebhookDeliver(job.data, { number: job.attemptsMade + 1, max: job.opts.attempts ?? 1 }),
      { connection, prefix: config.QUEUE_PREFIX, concurrency: 5 },
    ),
  ];

  for (const worker of workers) {
    worker.on("failed", (job, err) => {
      // Masked: error texts (SMTP replies, provider errors) can name people.
      logger.error("Job failed", { queue: worker.name, jobId: job?.id, error: maskEmailsInText(err.message) });
    });
    worker.on("completed", (job) => {
      logger.debug("Job completed", { queue: worker.name, jobId: job.id });
    });
  }

  logger.info("ClaimAI background workers started", { queues: workers.map((w) => w.name) });

  return workers;
}
