import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "./config.js";

/**
 * Object storage for original documents and rendered page images.
 * "s3" works with AWS S3 and with MinIO (S3_ENDPOINT). "local" keeps files on disk.
 */
let s3: S3Client | null = null;
function client(): S3Client {
  s3 ??= new S3Client({
    region: config.AWS_REGION,
    ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT, forcePathStyle: config.S3_FORCE_PATH_STYLE } : {}),
  });
  return s3;
}

function localPath(key: string): string {
  const root = path.resolve(config.STORAGE_DIR);
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error(`Invalid storage key: ${key}`);
  return full;
}

export async function putObject(key: string, body: Uint8Array, contentType: string): Promise<string> {
  if (config.STORAGE_DRIVER === "local") {
    const file = localPath(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  } else {
    await client().send(
      new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: body, ContentType: contentType }),
    );
  }
  return key;
}

export async function getObject(key: string, bucket = config.S3_BUCKET): Promise<Buffer> {
  if (config.STORAGE_DRIVER === "local") return readFile(localPath(key));
  const res = await client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!res.Body) throw new Error(`Empty object: ${key}`);
  return Buffer.from(await res.Body.transformToByteArray());
}

/** A time-limited GET URL (S3 only). Returns null for local storage. */
export async function presignedUrl(key: string, expiresInSeconds = 900): Promise<string | null> {
  if (config.STORAGE_DRIVER === "local") return null;
  return getSignedUrl(client(), new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }), {
    expiresIn: expiresInSeconds,
  });
}

/** Creates the bucket if it is missing (MinIO in local development). */
export async function ensureBucket(): Promise<void> {
  if (config.STORAGE_DRIVER === "local") return;
  try {
    await client().send(new HeadBucketCommand({ Bucket: config.S3_BUCKET }));
  } catch {
    await client().send(new CreateBucketCommand({ Bucket: config.S3_BUCKET }));
  }
}

export const s3Uri = (key: string) =>
  config.STORAGE_DRIVER === "s3" ? `s3://${config.S3_BUCKET}/${key}` : `file://${localPath(key)}`;
