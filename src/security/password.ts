import { hash, verify } from "@node-rs/argon2";
import crypto from "node:crypto";

/**
 * Argon2id password hashing (spec §6, §26). Parameters follow OWASP
 * password-storage guidance for Argon2id (memory-hard, tuned for a web
 * request budget).
 */
const ARGON2_OPTIONS = {
  memoryCost: 19456, // ~19 MiB
  timeCost: 2,
  parallelism: 1,
  algorithm: 2, // Argon2id
} as const;

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, plain: string): Promise<boolean> {
  try {
    return await verify(passwordHash, plain);
  } catch {
    return false;
  }
}

/**
 * Minimal, modern password policy (spec §72): length-based strength rather
 * than arbitrary complexity rules, plus a small local denylist of the most
 * common breached passwords. No external breach-checking API is called
 * (would leak password material); operators may wire in a k-anonymity HIBP
 * check later without changing this interface.
 */
const COMMON_PASSWORDS = new Set([
  "password", "password1", "12345678", "123456789", "qwertyuiop",
  "letmein1", "iloveyou1", "admin1234", "welcome123", "changeme123",
]);

export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (password.length < 12) return { valid: false, reason: "Password must be at least 12 characters." };
  if (password.length > 256) return { valid: false, reason: "Password is too long." };
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return { valid: false, reason: "This password is too common. Please choose another." };
  }
  return { valid: true };
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
