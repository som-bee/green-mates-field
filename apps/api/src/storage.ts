import fs from "node:fs";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { ApiConfig } from "./config.js";

export interface MediaStorage {
  readonly driver: "r2" | "local";
  createUploadUrl(key: string, contentType: string, expiresSec?: number): Promise<{ url: string; method: "PUT"; headers: Record<string, string> }>;
  createReadUrl(key: string, expiresSec?: number): Promise<string>;
  getObjectBuffer(key: string): Promise<Buffer>;
  putObjectBuffer(key: string, body: Buffer, contentType: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Production storage driver backed by Cloudflare R2 (S3-compatible, zero egress fees).
 * Clients upload directly to R2 via short-lived presigned PUT URLs so raw photos never hit the Pi disk or tunnel.
 */
export class R2MediaStorage implements MediaStorage {
  public readonly driver = "r2" as const;
  private readonly s3: S3Client;

  constructor(
    private readonly bucket: string,
    accountId: string,
    accessKeyId: string,
    secretAccessKey: string,
    private readonly publicBaseUrl: string
  ) {
    this.s3 = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  public async createUploadUrl(key: string, contentType: string, expiresSec = 300) {
    const cmd = new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType });
    const url = await getSignedUrl(this.s3, cmd, { expiresIn: expiresSec });
    return { url, method: "PUT" as const, headers: { "Content-Type": contentType } };
  }

  public async createReadUrl(key: string, expiresSec = 3600): Promise<string> {
    if (this.publicBaseUrl && !key.startsWith("raw/")) {
      return `${this.publicBaseUrl}/${key}`;
    }
    const cmd = new GetObjectCommand({ Bucket: this.bucket, Key: key });
    return getSignedUrl(this.s3, cmd, { expiresIn: expiresSec });
  }

  public async getObjectBuffer(key: string): Promise<Buffer> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) throw new Error(`Empty R2 object: ${key}`);
    return Buffer.from(bytes);
  }

  public async putObjectBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  public async deleteObject(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/**
 * Local disk fallback strictly for offline dev / CI tests when R2 credentials are not set.
 */
export class LocalMediaStorage implements MediaStorage {
  public readonly driver = "local" as const;

  constructor(private readonly baseDir: string, private readonly apiBasePath = "/api/media/local") {
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  private resolveSafe(key: string): string {
    const cleaned = key.replace(/^\/+/, "");
    const target = path.resolve(this.baseDir, cleaned);
    if (!target.startsWith(path.resolve(this.baseDir))) {
      throw new Error("Invalid media key");
    }
    return target;
  }

  public async createUploadUrl(key: string, contentType: string) {
    return {
      url: `${this.apiBasePath}?key=${encodeURIComponent(key)}`,
      method: "PUT" as const,
      headers: { "Content-Type": contentType },
    };
  }

  public async createReadUrl(key: string): Promise<string> {
    return `${this.apiBasePath}?key=${encodeURIComponent(key)}`;
  }

  public async getObjectBuffer(key: string): Promise<Buffer> {
    return fs.readFileSync(this.resolveSafe(key));
  }

  public async putObjectBuffer(key: string, body: Buffer): Promise<void> {
    const file = this.resolveSafe(key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }

  public async deleteObject(key: string): Promise<void> {
    const file = this.resolveSafe(key);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}

export function createStorage(cfg: ApiConfig): MediaStorage {
  if (cfg.r2AccountId && cfg.r2AccessKeyId && cfg.r2SecretAccessKey && cfg.r2Bucket) {
    return new R2MediaStorage(
      cfg.r2Bucket,
      cfg.r2AccountId,
      cfg.r2AccessKeyId,
      cfg.r2SecretAccessKey,
      cfg.r2PublicBaseUrl
    );
  }
  return new LocalMediaStorage(cfg.localMediaDir);
}
