import IORedis from "ioredis";

/**
 * Job queues of a test file live under their own key prefix (QUEUE_PREFIX),
 * so no worker of another test file, of a local dev setup or of the CI E2E
 * step picks them up, and a test never consumes someone else's jobs. These
 * helpers create such a prefix and remove exactly its keys afterwards.
 */
const TEST_PREFIX = /^(test|demo-test)-[A-Za-z0-9_-]{1,32}$/;

export function isTestQueuePrefix(prefix: string): boolean {
  return TEST_PREFIX.test(prefix);
}

/**
 * Deletes every Redis key of the queues under this test prefix, and nothing
 * else (keys are matched as `<prefix>:*`; the prefix cannot contain glob
 * characters). Refuses any prefix that is not a test prefix, so the shared
 * queues ("bull") can never be wiped from a test. Returns the number of keys
 * removed; 0 if Redis cannot be reached (then nothing was queued either).
 */
export async function removeQueueKeys(prefix: string, redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379"): Promise<number> {
  if (!isTestQueuePrefix(prefix)) throw new Error(`Refusing to remove queue keys of a non-test prefix: ${prefix}`);
  const redis = new IORedis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null, connectTimeout: 2000, enableOfflineQueue: false });
  try {
    await redis.connect();
  } catch {
    redis.disconnect();
    return 0;
  }
  let removed = 0;
  try {
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 500);
      cursor = next;
      if (keys.length > 0) removed += await redis.unlink(...keys);
    } while (cursor !== "0");
  } finally {
    redis.disconnect();
  }
  return removed;
}
