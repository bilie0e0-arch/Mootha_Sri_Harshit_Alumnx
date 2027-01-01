/**
 * What this file does:
 * Simple, dependency-free authentication helper using Node's built-in crypto:
 *   - Hashes user passwords safely with scrypt + random salt
 *   - Signs & verifies HTTP-only session cookies with HMAC-SHA256
 *   - Separates regular users ("user") from Alumnx team ("admin")
 */

import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { AuthUser, UserRole } from "@/types";

const SESSION_COOKIE_NAME = "alumnx_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET?.trim();
  if (secret) return secret;

  // Never allow a public fallback secret in production deployments
  if (process.env.NODE_ENV === "production") {
    throw new Error("Missing AUTH_SECRET environment variable in production.");
  }
  return "local-dev-fallback-secret-change-in-prod";
}

/**
 * Hashes a plain password with a random 16-byte salt using scrypt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

/**
 * Verifies a plain password against a stored "salt:hash" string safely.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    const parts = storedHash.split(":");
    if (parts.length !== 2) return false;
    const [salt, originalHex] = parts;
    if (!salt || !originalHex) return false;

    const derivedBuf = crypto.scryptSync(password, salt, 64);
    const originalBuf = Buffer.from(originalHex, "hex");
    if (derivedBuf.length !== originalBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, originalBuf);
  } catch {
    return false;
  }
}

/**
 * Creates a tamper-proof signed token containing the user's profile and role.
 */
export function signSessionToken(user: AuthUser): string {
  const payload = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    exp: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", getAuthSecret())
    .update(encodedPayload)
    .digest("base64url");

  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies the cookie signature and expiration, returning the AuthUser or null.
 */
export function verifySessionToken(token: string): AuthUser | null {
  try {
    const [encodedPayload, providedSig] = token.split(".");
    if (!encodedPayload || !providedSig) return null;

    const expectedSig = crypto
      .createHmac("sha256", getAuthSecret())
      .update(encodedPayload)
      .digest("base64url");

    const sigA = Buffer.from(providedSig);
    const sigB = Buffer.from(expectedSig);
    if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as {
      id: string;
      name: string;
      email: string;
      role: UserRole;
      exp: number;
    };

    if (!decoded.id || !decoded.email || decoded.exp < Date.now()) {
      return null;
    }

    return {
      id: decoded.id,
      name: decoded.name,
      email: decoded.email,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

/**
 * Reads the current logged-in user from the HTTP-only session cookie.
 */
export async function getSessionUser(): Promise<AuthUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

/**
 * Sets the HTTP-only session cookie after successful login or sign-up.
 */
export async function setSessionCookie(user: AuthUser): Promise<void> {
  const store = await cookies();
  const token = signSessionToken(user);

  store.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/**
 * Clears the session cookie on logout.
 */
export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);
}

/**
 * Extracts the caller's IP address for shared auth rate limiting.
 */
export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}
