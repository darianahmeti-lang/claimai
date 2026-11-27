import { Queue, type ConnectionOptions } from "bullmq";
import IORedis from "ioredis";
import { config } from "@/lib/config";

/**
 * Background job queues (spec §48). A dedicated worker process (see
 * scripts/worker.ts) consumes these so slow work (AI, malware scanning,
 * email delivery, retention) never blocks a web request — claim creation,
 * for example, must succeed even if AI/email/storage are temporarily down
 * (spec §186-188).
 */

let connection: IORedis | null = null;
export function getRedisConnection(): ConnectionOptions {
  if (!connection) {
    connection = new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null });
  }
  return connection as unknown as ConnectionOptions;
}

export const QUEUE_NAMES = {
  documentScan: "document.scan",
  documentExtract: "document.extract",
  claimAnalyze: "claim.analyze",
  emailSend: "email.send",
  retentionCleanup: "retention.cleanup",
  exportGenerate: "export.generate",
  webhookDeliver: "webhook.deliver",
} as const;

const defaultJobOptions = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 5000 },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 1000 },
};

function makeQueue<T extends object>(name: string) {
  return new Queue<T>(name, { connection: getRedisConnection(), prefix: config.QUEUE_PREFIX, defaultJobOptions });
}

export interface DocumentScanJob { documentId: string; tenantId: string }
export interface DocumentExtractJob { documentId: string; tenantId: string }
export interface ClaimAnalyzeJob { claimId: string; tenantId: string }
export interface EmailSendJob { emailEventId: string }
export interface ExportGenerateJob { privacyRequestId: string; tenantId: string }
export interface WebhookDeliverJob { webhookDeliveryId: string }

export const documentScanQueue = makeQueue<DocumentScanJob>(QUEUE_NAMES.documentScan);
export const documentExtractQueue = makeQueue<DocumentExtractJob>(QUEUE_NAMES.documentExtract);
export const claimAnalyzeQueue = makeQueue<ClaimAnalyzeJob>(QUEUE_NAMES.claimAnalyze);
export const emailSendQueue = makeQueue<EmailSendJob>(QUEUE_NAMES.emailSend);
export const retentionCleanupQueue = makeQueue<Record<string, never>>(QUEUE_NAMES.retentionCleanup);
export const exportGenerateQueue = makeQueue<ExportGenerateJob>(QUEUE_NAMES.exportGenerate);
export const webhookDeliverQueue = makeQueue<WebhookDeliverJob>(QUEUE_NAMES.webhookDeliver);

const allQueues = [
  documentScanQueue,
  documentExtractQueue,
  claimAnalyzeQueue,
  emailSendQueue,
  retentionCleanupQueue,
  exportGenerateQueue,
  webhookDeliverQueue,
];

/** Closes every queue and the shared Redis connection (used by tests/graceful shutdown). */
export async function closeAllQueues(): Promise<void> {
  await Promise.all(allQueues.map((q) => q.close()));
  await connection?.quit();
  connection = null;
}
