import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export interface StoredFileMeta {
  id: string;
  projectId: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

export function dataDir(): string {
  return path.resolve(process.env.DATA_DIR || ".melancholy-data");
}

function filesDir(): string {
  return path.join(dataDir(), "files");
}

export async function saveProjectFile(input: {
  projectId: string;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}): Promise<StoredFileMeta> {
  if (input.bytes.byteLength > 25 * 1024 * 1024) {
    throw new Error("File exceeds 25 MB limit.");
  }
  const id = crypto.randomUUID();
  const safeName = path.basename(input.name || "file").replace(/[^\w.\- ()\u4e00-\u9fff]/g, "_");
  const dir = filesDir();
  await fs.mkdir(dir, { recursive: true });
  const meta: StoredFileMeta = {
    id,
    projectId: input.projectId,
    name: safeName,
    mimeType: input.mimeType || "application/octet-stream",
    size: input.bytes.byteLength,
    createdAt: Date.now(),
  };
  await fs.writeFile(path.join(dir, `${id}.bin`), input.bytes);
  await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(meta), "utf8");
  return meta;
}

export async function readProjectFile(fileId: string): Promise<{
  meta: StoredFileMeta;
  bytes: Buffer;
} | null> {
  if (!/^[a-f0-9-]+$/i.test(fileId)) return null;
  const dir = filesDir();
  try {
    const rawMeta = await fs.readFile(path.join(dir, `${fileId}.json`), "utf8");
    const meta = JSON.parse(rawMeta) as StoredFileMeta;
    const bytes = await fs.readFile(path.join(dir, `${fileId}.bin`));
    return { meta, bytes };
  } catch {
    return null;
  }
}
