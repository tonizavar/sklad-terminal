import { Buffer } from "node:buffer";
import { scrypt } from "@noble/hashes/scrypt.js";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Хеш PIN: scrypt с солью, формат scrypt:salt:hash (hex). */
export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = Buffer.from(scrypt(pin, salt, { N: 16384, r: 8, p: 1, dkLen: 32 })).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const candidate = scrypt(pin, parts[1], { N: 16384, r: 8, p: 1, dkLen: 32 });
  const expected = Buffer.from(parts[2], "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function sha256hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function newSessionToken(): string {
  return randomBytes(32).toString("hex");
}
