import fs from "node:fs/promises";
import path from "node:path";
import type { StorageProvider } from "@/storage/types";

/**
 * Local-disk mock storage provider for development/CI/test where no real
 * S3/MinIO endpoint is configured. Data never leaves the machine. Not for
 * production use — see docs/DEPLOYMENT.md.
 */
const ROOT = path.join(process.cwd(), ".local-storage");

function resolvePath(key: string): string {
  const safe = key.replace(/\.\./g, "");
  return path.join(ROOT, safe);
}

export class MockStorageProvider implements StorageProvider {
  async putObject({ key, body }: { key: string; body: Buffer }) {
    const filePath = resolvePath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, body);
  }

  async getObject(key: string): Promise<Buffer> {
    return fs.readFile(resolvePath(key));
  }

  async deleteObject(key: string): Promise<void> {
    await fs.rm(resolvePath(key), { force: true });
  }

  async getSignedDownloadUrl(): Promise<string | null> {
    // No real signed-URL scheme locally; the download API route streams
    // bytes directly after its own auth/tenant checks.
    return null;
  }
}
