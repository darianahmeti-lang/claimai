export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
}

export interface StorageProvider {
  putObject(input: PutObjectInput): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  /** Returns a short-lived, authenticated download URL (or null if the caller should stream via getObject instead). */
  getSignedDownloadUrl(key: string, ttlSeconds: number, filename: string): Promise<string | null>;
}
