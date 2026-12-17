import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { get as blobGet, put as blobPut } from "@vercel/blob";
import { config } from "./config.js";

/**
 * Object storage behind a two-function interface.
 *  - local: files on disk under STORAGE_DIR (development, single machine).
 *  - blob:  a private Vercel Blob store (Vercel deployments; token from BLOB_READ_WRITE_TOKEN).
 *  - s3:    an S3 bucket (production). Credentials come from the default AWS chain,
 *           i.e. the pod's IAM role (EKS Pod Identity / IRSA); no keys in env.
 * Keys are generated here; user-supplied filenames are never used as paths.
 */
const root = path.resolve(config.STORAGE_DIR);
const s3 =
  config.STORAGE_DRIVER === "s3"
    ? new S3Client({
        region: config.AWS_REGION,
        ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT, forcePathStyle: true } : {}),
      })
    : null;

function newKey(prefix: string, originalName: string): string {
  const safe = path.basename(originalName).replace(/[^\w.\-]/g, "_");
  return `${prefix}/${randomUUID()}-${safe}`;
}

export async function putObject(prefix: string, originalName: string, data: Buffer): Promise<string> {
  const key = newKey(prefix, originalName);
  if (config.STORAGE_DRIVER === "blob") {
    await blobPut(key, data, { access: "private", addRandomSuffix: false });
    return key;
  }
  if (s3) {
    await s3.send(new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: data }));
    return key;
  }
  const full = path.join(root, key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, data);
  return key;
}

export async function getObject(key: string): Promise<Buffer> {
  if (config.STORAGE_DRIVER === "blob") {
    if (key.includes("..") || key.startsWith("/")) throw new Error("Invalid storage key");
    const res = await blobGet(key, { access: "private" });
    if (!res || res.statusCode !== 200) throw new Error(`Object not found: ${key}`);
    return Buffer.from(await new Response(res.stream).arrayBuffer());
  }
  if (s3) {
    if (key.includes("..") || key.startsWith("/")) throw new Error("Invalid storage key");
    const res = await s3.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
    if (!res.Body) throw new Error(`Empty object: ${key}`);
    return Buffer.from(await res.Body.transformToByteArray());
  }
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key");
  return readFile(full);
}
