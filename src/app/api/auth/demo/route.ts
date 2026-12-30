/**
 * What this file does:
 * Creates a fresh, isolated "Demo Student" profile in 1 click (POST /api/auth/demo)
 * so evaluators can test the user experience immediately without typing a form,
 * while still keeping each demo tester's conversations private from other users.
 */

import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { hashPassword, setSessionCookie } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { AuthUser } from "@/types";

export const runtime = "nodejs";

export async function POST() {
  try {
    const supabase = getSupabaseAdmin();
    const shortId = crypto.randomBytes(3).toString("hex");
    const email = `demo-${shortId}@alumnx-guest.local`;

    const { data: created, error } = await supabase
      .from("app_users")
      .insert({
        name: `Demo Student (${shortId})`,
        email,
        password_hash: hashPassword(crypto.randomBytes(16).toString("hex")),
        role: "user",
      })
      .select("id, name, email, role")
      .single();

    if (error || !created) {
      throw new Error(error?.message || "Failed to create demo profile.");
    }

    const user: AuthUser = {
      id: created.id,
      name: created.name,
      email: created.email,
      role: "user",
    };

    await setSessionCookie(user);
    return NextResponse.json({ user });
  } catch (err) {
    console.error("Error in POST /api/auth/demo:", err);
    return NextResponse.json({ error: "Could not start demo session." }, { status: 500 });
  }
}
