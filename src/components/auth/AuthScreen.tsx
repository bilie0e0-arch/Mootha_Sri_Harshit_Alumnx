"use client";

/**
 * What this file does:
 * Clean Sign In / Create Account screen paired with a side-by-side
 * "Recruiter & Evaluator Quick Access" panel showing 3 pre-seeded Demo Student
 * accounts + the Test Admin credentials for effortless 1-click testing.
 */

import { useEffect, useState } from "react";
import { LogIn, ShieldCheck, Sparkles, User, UserPlus } from "lucide-react";
import type { AuthUser } from "@/types";

interface DemoAccountCard {
  name: string;
  email: string;
  password: string;
  role: "user" | "admin";
  bio: string;
}

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [demoStudents, setDemoStudents] = useState<DemoAccountCard[]>([]);
  const [demoAdmin, setDemoAdmin] = useState<DemoAccountCard | null>(null);

  useEffect(() => {
    fetch("/api/auth/demo-info")
      .then((res) => res.json())
      .then((data: { students?: DemoAccountCard[]; admin?: DemoAccountCard | null }) => {
        setDemoStudents(data.students ?? []);
        setDemoAdmin(data.admin ?? null);
      })
      .catch(() => undefined);
  }, []);

  const signInWithCredentials = async (loginEmail: string, loginPassword: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Sign in failed.");
      }
      onAuthenticated(data.user as AuthUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "login") {
      await signInWithCredentials(email, password);
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Registration failed.");
      }
      onAuthenticated(data.user as AuthUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create account.");
    } finally {
      setLoading(false);
    }
  };

  const handleGuestDemo = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/demo", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Demo login failed.");
      onAuthenticated(data.user as AuthUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start demo.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f0f2f5] p-4 sm:p-6">
      <div className="grid w-full max-w-4xl grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Standard Sign In / Sign Up Card */}
        <div className="overflow-hidden rounded-2xl bg-white shadow-md ring-1 ring-gray-200 lg:col-span-6">
          <div className="bg-[#075e54] px-6 py-5 text-white">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-200 text-lg font-bold text-[#075e54]">
                A
              </div>
              <div>
                <h1 className="text-base font-semibold">Alumnx AI Labs Assistant</h1>
                <p className="text-xs text-emerald-100">
                  Private chats, resume job matcher & analytics
                </p>
              </div>
            </div>
          </div>

          <div className="p-6">
            <div className="mb-5 grid grid-cols-2 rounded-lg bg-gray-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`rounded-md py-2 transition ${
                  mode === "login" ? "bg-white text-[#075e54] shadow-xs" : "text-gray-600"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError(null);
                }}
                className={`rounded-md py-2 transition ${
                  mode === "register" ? "bg-white text-[#075e54] shadow-xs" : "text-gray-600"
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === "register" && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-700">Full Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Aarav Sharma"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-[#008069]"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-[#008069]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">Password</label>
                <input
                  type="password"
                  required
                  minLength={4}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-[#008069]"
                />
              </div>

              {error && (
                <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#008069] py-2.5 text-sm font-semibold text-white transition hover:bg-[#006d59] disabled:opacity-50"
              >
                {mode === "login" ? (
                  <>
                    <LogIn className="h-4 w-4" />
                    {loading ? "Signing in..." : "Sign In"}
                  </>
                ) : (
                  <>
                    <UserPlus className="h-4 w-4" />
                    {loading ? "Creating account..." : "Create Account"}
                  </>
                )}
              </button>
            </form>

            <div className="my-4 flex items-center gap-3 text-xs text-gray-400">
              <div className="h-px flex-1 bg-gray-200" />
              <span>or</span>
              <div className="h-px flex-1 bg-gray-200" />
            </div>

            <button
              type="button"
              onClick={handleGuestDemo}
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 py-2.5 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-emerald-700" />
              Create Fresh Guest Session
            </button>
          </div>
        </div>

        {/* Right: Recruiter & Evaluator Quick Access Panel */}
        <div className="flex flex-col justify-between rounded-2xl bg-white p-6 shadow-md ring-1 ring-gray-200 lg:col-span-6">
          <div>
            <h2 className="text-sm font-semibold text-gray-900">
              Recruiter &amp; Evaluator Quick Access
            </h2>
            <p className="mt-1 text-xs text-gray-500">
              Use any account below to test private user chats or the Admin Analytics Dashboard in 1 click.
            </p>

            {/* 3 Demo Student Accounts */}
            <div className="mt-4 space-y-2.5">
              {demoStudents.map((acc) => (
                <div
                  key={acc.email}
                  className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50/70 p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <User className="h-3.5 w-3.5 text-emerald-700" />
                      <span className="text-xs font-semibold text-gray-900">{acc.name}</span>
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                        User
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-gray-600">
                      {acc.email} &middot; {acc.password}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => signInWithCredentials(acc.email, acc.password)}
                    className="shrink-0 rounded-lg bg-[#008069] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#006d59] disabled:opacity-50"
                  >
                    Sign In
                  </button>
                </div>
              ))}
            </div>

            {/* Admin Account Card */}
            {demoAdmin && (
              <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-indigo-700" />
                      <span className="text-xs font-semibold text-indigo-950">
                        {demoAdmin.name}
                      </span>
                      <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                        Admin (/analytics)
                      </span>
                    </div>
                    <p className="mt-1 truncate font-mono text-[11px] text-indigo-900">
                      {demoAdmin.email} &middot; {demoAdmin.password}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => signInWithCredentials(demoAdmin.email, demoAdmin.password)}
                    className="shrink-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
                  >
                    Admin Login
                  </button>
                </div>
              </div>
            )}
          </div>

          <p className="mt-4 text-[11px] text-gray-400">
            Tip: Sign in as Aarav, ask a question, then sign out and sign in as Priya to verify
            chat histories stay completely isolated per profile.
          </p>
        </div>
      </div>
    </div>
  );
}
