/**
 * Returns the currently signed-in user profile (GET /api/auth/me), or null if
 * the visitor is not authenticated. Always bypasses HTTP caching.
 */

import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reads the session cookie and returns the active user without caching. */
export async function GET() {
  const user = await getSessionUser();
  return NextResponse.json({ user }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
