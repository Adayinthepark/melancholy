import crypto from "node:crypto";

const DEFAULT_DEV_KEY = "0".repeat(64);

function masterKeyBytes(): Buffer {
  const value = process.env.MASTER_KEY || (process.env.NODE_ENV === "production" ? "" : DEFAULT_DEV_KEY);
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new Error("MASTER_KEY must be a 64-character hex string.");
  }
  return Buffer.from(value, "hex");
}

export function sealSecret(plaintext: string, aad: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKeyBytes(), iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  });
}

export function unsealSecret(sealed: string, aad: string): string {
  const parsed = JSON.parse(sealed) as { iv: string; tag: string; data: string };
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    masterKeyBytes(),
    Buffer.from(parsed.iv, "base64"),
  );
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(parsed.tag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(parsed.data, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}
