import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "@/lib/config";
import type { StorageProvider } from "@/storage/types";

/**
 * Private, S3-compatible object storage (spec §9): works against AWS S3 or
 * MinIO (local dev / self-hosted) via STORAGE_ENDPOINT. The bucket must
 * never be public — this provider only ever issues short-lived signed URLs.
 */
export class S3StorageProvider implements StorageProvider {
  private client: S3Client;

  constructor() {
    this.client = new S3Client({
      region: config.STORAGE_REGION,
      endpoint: config.STORAGE_ENDPOINT,
      forcePathStyle: config.STORAGE_FORCE_PATH_STYLE,
      credentials:
        config.STORAGE_ACCESS_KEY_ID && config.STORAGE_SECRET_ACCESS_KEY
          ? { accessKeyId: config.STORAGE_ACCESS_KEY_ID, secretAccessKey: config.STORAGE_SECRET_ACCESS_KEY }
          : undefined,
    });
  }

  async putObject({ key, body, contentType }: { key: string; body: Buffer; contentType: string }) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: config.STORAGE_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        ServerSideEncryption: "AES256",
      }),
    );
  }

  async getObject(key: string): Promise<Buffer> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: config.STORAGE_BUCKET, Key: key }));
    const chunks: Uint8Array[] = [];
    const stream = res.Body as unknown as AsyncIterable<Uint8Array>;
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: config.STORAGE_BUCKET, Key: key }));
  }

  async getSignedDownloadUrl(key: string, ttlSeconds: number, filename: string): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: config.STORAGE_BUCKET,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${filename.replace(/"/g, "")}"`,
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }
}
