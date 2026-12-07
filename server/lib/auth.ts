import crypto from "node:crypto";
import { timingSafeEqualStr } from "./crypto.js";

const ITERATIONS = 100_000;
const KEY_LENGTH = 32;
const DIGEST = "sha256";

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto
    .pbkdf2Sync(password, salt, ITERATIONS, KEY_LENGTH, DIGEST)
    .toString("hex");
  return `pbkdf2:${ITERATIONS}:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  const salt = parts[2];
  const expected = parts[3];
  if (!Number.isFinite(iterations) || iterations < 10_000) return false;
  const actual = crypto
    .pbkdf2Sync(password, salt, iterations, KEY_LENGTH, DIGEST)
    .toString("hex");
  return timingSafeEqualStr(actual, expected);
}

export function verifyWorkspaceKey(candidate: string): boolean {
  const expected = process.env.WORKSPACE_KEY || "";
  if (expected.length < 16 || !candidate) return false;
  return timingSafeEqualStr(candidate.trim(), expected.trim());
}

export function parseCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

export function sessionCookieHeader(token: string, secure: boolean, maxAgeSec = 60 * 60 * 24 * 30): string {
  const flags = [
    `melancholy_session=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}
