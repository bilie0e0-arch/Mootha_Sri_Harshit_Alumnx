/**
 * What this file does:
 * Creates a new individual student/user account (POST /api/auth/register)
 * so every user has their own private conversation history across devices.
 * Always assigns role = "user" (never "admin").
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, hashPassword, setSessionCookie } from "@/lib/auth";
import { checkAuthRateLimit, getSupabaseAdmin } from "@/lib/supabase";
import type { AuthUser } from "@/types";

export const runtime = "nodejs";

const RegisterSchema = z.object({
  name: z.string().trim().min(2, "Full name must be at least 2 characters.").max(60),
  email: z
    .string()
    .trim()
    .email("Please enter a valid email address.")
    .max(120)
    .refine((val) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val), {
      message: "Please enter a valid email address with a domain (e.g. name@example.com).",
    }),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long.")
    .max(100)
    .refine((val) => /[a-zA-Z]/.test(val) && /\d/.test(val), {
      message: "Password must include at least one letter and one number.",
    }),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = RegisterSchema.safeParse(body);

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message;
      return NextResponse.json(
        { error: firstIssue || "Please provide a valid name, email, and password." },
        { status: 400 }
      );
    }

    const emailLower = parsed.data.email.toLowerCase();
    const clientIp = getClientIp(req);
    const [emailAllowed, ipAllowed] = await Promise.all([
      checkAuthRateLimit(emailLower),
      clientIp !== "unknown" ? checkAuthRateLimit(`ip:${clientIp}`, 30, 15) : Promise.resolve(true),
    ]);

    if (!emailAllowed || !ipAllowed) {
      return NextResponse.json(
        { error: "Too many registration attempts. Please wait 15 minutes and try again." },
        { status: 429 }
      );
    }

    const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase();
    if (adminEmail && emailLower === adminEmail) {
      return NextResponse.json(
        { error: "This email is reserved. Please sign in instead." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();

    const { data: existing } = await supabase
      .from("app_users")
      .select("id")
      .eq("email", emailLower)
      .maybeSingle();

    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists. Please sign in." },
        { status: 409 }
      );
    }

    const passwordHash = hashPassword(parsed.data.password);
    const { data: created, error } = await supabase
      .from("app_users")
      .insert({
        name: parsed.data.name,
        email: emailLower,
        password_hash: passwordHash,
        role: "user",
      })
      .select("id, name, email, role")
      .single();

    if (error || !created) {
      throw new Error(error?.message || "Could not create user.");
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
    console.error("Error in POST /api/auth/register:", err);
    return NextResponse.json({ error: "Registration failed." }, { status: 500 });
  }
}
