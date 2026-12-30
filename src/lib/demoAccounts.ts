/**
 * What this file does:
 * Defines the 3 pre-configured Demo Student accounts for recruiters and evaluators
 * and ensures they exist in Supabase app_users so 1-click sign-in works immediately.
 */

import { hashPassword } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export interface DemoAccountInfo {
  name: string;
  email: string;
  password: string;
  role: "user" | "admin";
  bio: string;
}

export const DEMO_STUDENT_ACCOUNTS: DemoAccountInfo[] = [
  {
    name: "Aarav Sharma",
    email: "aarav@demo.alumnx.com",
    password: "DemoUser#1",
    role: "user",
    bio: "Prospective AI FDE Accelerator learner",
  },
  {
    name: "Priya Nair",
    email: "priya@demo.alumnx.com",
    password: "DemoUser#2",
    role: "user",
    bio: "Software engineer exploring AI jobs",
  },
  {
    name: "Rohan Verma",
    email: "rohan@demo.alumnx.com",
    password: "DemoUser#3",
    role: "user",
    bio: "Senior leader checking Mentorship",
  },
];

let seededThisBoot = false;

/**
 * Inserts any missing demo student rows into app_users once per server boot.
 */
export async function ensureDemoStudentsSeeded(): Promise<void> {
  if (seededThisBoot) return;

  try {
    const supabase = getSupabaseAdmin();
    for (const acc of DEMO_STUDENT_ACCOUNTS) {
      const { data: existing } = await supabase
        .from("app_users")
        .select("id")
        .eq("email", acc.email)
        .maybeSingle();

      if (!existing) {
        await supabase.from("app_users").insert({
          name: acc.name,
          email: acc.email,
          password_hash: hashPassword(acc.password),
          role: "user",
        });
      }
    }
    seededThisBoot = true;
  } catch {
    // Do not crash login screen if DB is unreachable
  }
}
