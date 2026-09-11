import { config } from "@/lib/config";
import type { StorageProvider } from "@/storage/types";
import { MockStorageProvider } from "@/storage/mock-provider";
import { S3StorageProvider } from "@/storage/s3-provider";

let provider: StorageProvider | null = null;

export function getStorageProvider(): StorageProvider {
  if (!provider) {
    provider = config.STORAGE_PROVIDER === "s3" ? new S3StorageProvider() : new MockStorageProvider();
  }
  return provider;
}

export * from "@/storage/types";
