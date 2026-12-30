/**
 * What this file does:
 * Loads our structured Knowledge Base files (JSON + Markdown) from src/data/kb/.
 * Instead of splitting a 17-page PDF into blind vector chunks, this deterministic
 * loader fetches complete sections so pricing tables and schedules stay intact.
 */

import fs from "node:fs";
import path from "node:path";

export type KbSectionKey =
  | "programs"
  | "curriculum"
  | "founder_company"
  | "projects"
  | "alumni"
  | "talent_hunt"
  | "career_advice"
  | "policies";

const SECTION_FILES: Record<KbSectionKey, string> = {
  programs: "programs.json",
  curriculum: "curriculum.md",
  founder_company: "founder_company.md",
  projects: "projects.json",
  alumni: "alumni.json",
  talent_hunt: "talent_hunt.json",
  career_advice: "career_advice.md",
  policies: "policies.json",
};

// Simple in-memory cache so we read the static KB files from disk only once
const kbCache = new Map<KbSectionKey, string>();

function readSectionFromDisk(key: KbSectionKey): string {
  const existing = kbCache.get(key);
  if (existing !== undefined) return existing;

  const filePath = path.join(process.cwd(), "src", "data", "kb", SECTION_FILES[key]);
  const raw = fs.readFileSync(filePath, "utf8");
  kbCache.set(key, raw);
  return raw;
}

/**
 * Loads and formats the requested KB sections into one clean context block
 * for Stage 3 (the grounded response generator).
 */
export function loadKbSections(keys: KbSectionKey[]): string {
  // Always keep at least one unique copy of each requested section
  const uniqueKeys = Array.from(new Set(keys));
  if (uniqueKeys.length === 0) {
    return "";
  }

  return uniqueKeys
    .map((key) => `=== KNOWLEDGE BASE SECTION: ${key.toUpperCase()} ===\n${readSectionFromDisk(key)}`)
    .join("\n\n");
}

/**
 * Returns the polite fallback text used when a question is genuinely outside
 * what the Alumnx AI Labs Knowledge Base covers.
 */
export function getAbstentionReply(): string {
  const rawPolicies = readSectionFromDisk("policies");
  try {
    const parsed = JSON.parse(rawPolicies) as { abstention_template?: string };
    if (parsed.abstention_template) {
      return parsed.abstention_template;
    }
  } catch {
    // Fall back to safe hardcoded message if JSON is ever malformed
  }
  return "That specific information is not available in the Alumnx AI Labs Knowledge Base. Please contact the Alumnx team at support@alumnx.com or +91 99490 14298 (WhatsApp).";
}

/**
 * Returns the dummy-data blocklist phrases from policies.json so Stage 4
 * can guarantee screenshot placeholder text never leaks into real answers.
 */
export function getDummyBlocklist(): string[] {
  const rawPolicies = readSectionFromDisk("policies");
  try {
    const parsed = JSON.parse(rawPolicies) as { dummy_data_blocklist?: string[] };
    return parsed.dummy_data_blocklist ?? [];
  } catch {
    return ["AI FDE Apprenticeship", "12 weeks", "Jan 19, 2027"];
  }
}
