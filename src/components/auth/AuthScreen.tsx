"use client";

/**
 * What this file does:
 * Simple, clean Sign In / Sign Up screen for the Alumnx AI Labs Assistant.
 * Supports:
 *   1. Individual User Sign Up / Sign In (private chat history across devices)
 *   2. 1-click "Continue as Demo Student" for fast evaluation
 *   3. Admin Sign In (unlocks the /analytics dashboard for the Alumnx team)
 */

import { useState } from "react";
import { Lock, LogIn, UserPlus, Sparkles } from "lucide-react";
import type { AuthUser } from "@/types";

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login" ? { email, password } : { name, email, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Authentication failed.");
      }

      onAuthenticated(data.user as AuthUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/demo", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Demo login failed.");
      }
      onAuthenticated(data.user as AuthUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start demo.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f0f2f5] p-4">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-md ring-1 ring-gray-200">
        {/* WhatsApp-inspired Header */}
        <div className="bg-[#075e54] px-6 py-5 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-200 text-lg font-bold text-[#075e54]">
              A
            </div>
            <div>
              <h1 className="text-base font-semibold">Alumnx AI Labs Assistant</h1>
              <p className="text-xs text-emerald-100">
                Sign in to save your private chats & resume matches
              </p>
            </div>
          </div>
        </div>

        <div className="p-6">
          {/* Mode Switcher */}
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

          {/* 1-click Demo Student Option */}
          <div className="my-5 flex items-center gap-3 text-xs text-gray-400">
            <div className="h-px flex-1 bg-gray-200" />
            <span>or quick preview</span>
            <div className="h-px flex-1 bg-gray-200" />
          </div>

          <button
            type="button"
            onClick={handleDemoLogin}
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 py-2.5 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4 text-emerald-700" />
            Continue as Demo Student
          </button>

          <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] text-gray-500">
            <Lock className="h-3 w-3" />
            Alumnx Team? Sign in with your Admin credentials to view Analytics.
          </p>
        </div>
      </div>
    </div>
  );
}
