import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";

/**
 * Local-disk object storage. Swap for S3 (same interface) in a client deployment.
 * Keys are relative paths; never trust user-supplied filenames as paths.
 */
const root = path.resolve(config.STORAGE_DIR);

export async function putObject(prefix: string, originalName: string, data: Buffer): Promise<string> {
  const safe = path.basename(originalName).replace(/[^\w.\-]/g, "_");
  const key = `${prefix}/${randomUUID()}-${safe}`;
  const full = path.join(root, key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, data);
  return key;
}

export async function getObject(key: string): Promise<Buffer> {
  const full = path.resolve(root, key);
  if (!full.startsWith(root)) throw new Error("Invalid storage key");
  return readFile(full);
}
