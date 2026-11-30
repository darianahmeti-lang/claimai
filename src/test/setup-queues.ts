import crypto from "node:crypto";
import { afterAll } from "vitest";
import { isTestQueuePrefix, removeQueueKeys } from "@/test/queue-isolation";

/**
 * Vitest setup (vitest.config.ts): every test file runs on its own job
 * queues. Without this, all files shared the default queues on one Redis:
 * a worker running alongside (local dev, another test file) could pick up a
 * test's jobs — and send its webhook deliveries — and jobs stayed behind.
 * A file may choose its own test prefix (vi.hoisted) before the queues load.
 */
// Always a fresh prefix, even if one is inherited from the environment:
// a shared prefix would let one file's cleanup remove another file's jobs.
process.env.QUEUE_PREFIX = `test-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;

afterAll(async () => {
  // Read at the end: the file may have set its own prefix.
  const prefix = process.env.QUEUE_PREFIX ?? "";
  if (isTestQueuePrefix(prefix)) await removeQueueKeys(prefix);
});
