/**
 * What this file does:
 * Shared helper utilities for CLI evaluation scripts (eval/run-eval.ts and
 * eval/stress-test.ts): loads .env.local and checks pipe-separated keyword matches.
 */

import fs from "node:fs";
import path from "node:path";

/**
 * Reads .env.local into process.env when running standalone CLI scripts.
 */
export function loadLocalEnv(): void {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

/**
 * Checks whether any pipe-separated synonym ("26 Feb|February 26") matches in answerLower.
 */
export function matchesAnySynonym(answerLower: string, pattern: string): boolean {
  return pattern
    .split("|")
    .map((part) => part.trim().toLowerCase())
    .some((part) => part.length > 0 && answerLower.includes(part));
}
