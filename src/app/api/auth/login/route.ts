/**
 * What this file does:
 * Authenticates both regular users and the Alumnx Admin account (POST /api/auth/login):
 *   - Admin credentials come strictly from ADMIN_EMAIL and ADMIN_PASSWORD env vars
 *   - Regular users are verified against their scrypt password hash in app_users
 */

import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, hashPassword, setSessionCookie, verifyPassword } from "@/lib/auth";
import { checkAuthRateLimit, getSupabaseAdmin } from "@/lib/supabase";
import type { AuthUser } from "@/types";

export const runtime = "nodejs";

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

function safeStringMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = LoginSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: "Valid email and password are required." }, { status: 400 });
    }

    const emailLower = parsed.data.email.toLowerCase();
    const password = parsed.data.password;

    const clientIp = getClientIp(req);
    const [emailAllowed, ipAllowed] = await Promise.all([
      checkAuthRateLimit(emailLower),
      clientIp !== "unknown" ? checkAuthRateLimit(`ip:${clientIp}`, 30, 15) : Promise.resolve(true),
    ]);

    if (!emailAllowed || !ipAllowed) {
      return NextResponse.json(
        { error: "Too many login attempts. Please wait 15 minutes and try again." },
        { status: 429 }
      );
    }

    const supabase = getSupabaseAdmin();

    // 1. Check if this matches the configured Alumnx Admin credentials in env vars
    const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD || "";

    if (adminEmail && adminPassword && emailLower === adminEmail) {
      if (!safeStringMatch(password, adminPassword)) {
        return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
      }

      // Ensure an admin row exists in app_users so chats/logs remain consistent
      let { data: adminRow } = await supabase
        .from("app_users")
        .select("id, name, email, role")
        .eq("email", adminEmail)
        .maybeSingle();

      if (!adminRow) {
        const { data: createdAdmin, error: createErr } = await supabase
          .from("app_users")
          .insert({
            name: "Alumnx Admin",
            email: adminEmail,
            password_hash: hashPassword(adminPassword),
            role: "admin",
          })
          .select("id, name, email, role")
          .single();

        if (createErr || !createdAdmin) {
          throw new Error(createErr?.message || "Failed to initialize admin profile.");
        }
        adminRow = createdAdmin;
      }

      const adminUser: AuthUser = {
        id: adminRow.id,
        name: adminRow.name,
        email: adminRow.email,
        role: "admin",
      };
      await setSessionCookie(adminUser);
      return NextResponse.json({ user: adminUser });
    }

    // 2. Otherwise verify a standard user account from app_users
    const { data: userRow } = await supabase
      .from("app_users")
      .select("id, name, email, password_hash, role")
      .eq("email", emailLower)
      .maybeSingle();

    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const user: AuthUser = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      role: userRow.role === "admin" ? "admin" : "user",
    };

    await setSessionCookie(user);
    return NextResponse.json({ user });
  } catch (err) {
    console.error("Error in POST /api/auth/login:", err);
    return NextResponse.json({ error: "Sign in failed." }, { status: 500 });
  }
}
