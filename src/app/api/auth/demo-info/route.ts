/**
 * What this file does:
 * Exposes the 3 Demo Student credentials + Evaluator Admin credentials
 * (GET /api/auth/demo-info) and ensures the demo users are seeded in Supabase
 * so recruiters can test multi-user chat isolation and the Admin dashboard effortlessly.
 */

import { NextResponse } from "next/server";
import { DEMO_STUDENT_ACCOUNTS, ensureDemoStudentsSeeded } from "@/lib/demoAccounts";

export const runtime = "nodejs";

export async function GET() {
  await ensureDemoStudentsSeeded();

  const adminEmail = (process.env.ADMIN_EMAIL || "").trim();
  const adminPassword = process.env.ADMIN_PASSWORD || "";

  const adminAccount =
    adminEmail && adminPassword
      ? {
          name: "Alumnx Team Admin",
          email: adminEmail,
          password: adminPassword,
          role: "admin" as const,
          bio: "Unlocks /analytics dashboard",
        }
      : null;

  return NextResponse.json({
    students: DEMO_STUDENT_ACCOUNTS,
    admin: adminAccount,
  });
}
