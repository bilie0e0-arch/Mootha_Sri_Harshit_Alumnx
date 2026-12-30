/**
 * What this file does:
 * Signs the current user out by clearing the HTTP-only session cookie (POST /api/auth/logout).
 */

import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth";

export const runtime = "nodejs";

export async function POST() {
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
