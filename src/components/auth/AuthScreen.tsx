"use client";

/**
 * What this file does:
 * Production Sign In and Create Account screen in a clean minimalist monochrome
 * layout. Enforces balanced email + password rules (8+ chars, letter & number,
 * confirmation on sign-up) with zero exposed credentials.
 */

import { useState } from "react";
import { Check, Eye, EyeOff, LogIn, ShieldCheck, UserPlus } from "lucide-react";
import type { AuthUser } from "@/types";

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
}

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasMinLength = password.length >= 8;
  const hasLetterAndNumber = /[a-zA-Z]/.test(password) && /\d/.test(password);

  const switchMode = (nextMode: "login" | "register") => {
    setMode(nextMode);
    setError(null);
    setConfirmPassword("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!EMAIL_FORMAT_RE.test(trimmedEmail)) {
      setError("Please enter a valid email address (e.g. name@example.com).");
      return;
    }

    if (mode === "register") {
      if (name.trim().length < 2) {
        setError("Full name must be at least 2 characters.");
        return;
      }
      if (!hasMinLength || !hasLetterAndNumber) {
        setError("Password must be at least 8 characters and include a letter and a number.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }

    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login"
          ? { email: trimmedEmail, password }
          : { name: name.trim(), email: trimmedEmail, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.error || (mode === "login" ? "Sign in failed." : "Registration failed.")
        );
      }

      onAuthenticated(data.user as AuthUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-white via-orange-50/35 to-white px-4 py-8">
      <div className="w-full max-w-md rounded-2xl border border-orange-200/80 bg-white p-7 shadow-sm">
        {/* Brand Header */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-orange-600 via-orange-500 to-amber-500 text-base font-bold text-white shadow-xs">
            A
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-zinc-950">
              Alumnx AI Labs
            </h1>
            <p className="text-xs text-zinc-600">
              FDE Assistant &amp; Resume Job Matcher
            </p>
          </div>
        </div>

        {/* Sign In / Create Account Switcher */}
        <div className="mt-6 grid grid-cols-2 rounded-lg border border-orange-100 bg-orange-50/50 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`rounded-md py-2 transition ${
              mode === "login"
                ? "bg-white font-semibold text-zinc-950 shadow-xs ring-1 ring-orange-200/70"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
            className={`rounded-md py-2 transition ${
              mode === "register"
                ? "bg-white font-semibold text-zinc-950 shadow-xs ring-1 ring-orange-200/70"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            Create Account
          </button>
        </div>

        {/* Auth Form */}
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === "register" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-800">
                Full Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-950 outline-none transition placeholder:text-zinc-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-800">
              Email Address
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-950 outline-none transition placeholder:text-zinc-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-800">
              Password
            </label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                required
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-zinc-300 bg-white py-2.5 pl-3.5 pr-10 text-sm text-zinc-950 outline-none transition placeholder:text-zinc-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-400 transition hover:text-orange-600"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            {mode === "register" && (
              <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition ${
                    hasMinLength
                      ? "bg-orange-600 text-white"
                      : "bg-zinc-100 text-zinc-500"
                  }`}
                >
                  <Check className="h-3 w-3" />
                  8+ characters
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition ${
                    hasLetterAndNumber
                      ? "bg-orange-600 text-white"
                      : "bg-zinc-100 text-zinc-500"
                  }`}
                >
                  <Check className="h-3 w-3" />
                  Letter &amp; number
                </span>
              </div>
            )}
          </div>

          {mode === "register" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-800">
                Confirm Password
              </label>
              <input
                type={showPassword ? "text" : "password"}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-950 outline-none transition placeholder:text-zinc-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
              />
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-orange-300 bg-orange-50 px-3.5 py-2.5 text-xs font-medium text-zinc-950">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-600 to-orange-500 py-2.5 text-sm font-medium text-white shadow-xs transition hover:from-orange-700 hover:to-orange-600 disabled:opacity-50"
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

        {/* Privacy & Security Caption */}
        <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-orange-100 pt-4 text-[11px] text-zinc-600">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-orange-600" />
          <span>Private workspace &middot; Resumes processed in memory only</span>
        </div>
      </div>
    </div>
  );
}
