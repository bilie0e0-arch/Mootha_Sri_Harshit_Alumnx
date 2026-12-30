/**
 * What this file does:
 * Returns the currently signed-in user profile (GET /api/auth/me), or null if
 * the visitor has not signed in yet.
 */

import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";

export async function GET() {
  const user = await getSessionUser();
  return NextResponse.json({ user });
}
