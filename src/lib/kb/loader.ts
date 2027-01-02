/**
 * What this file does:
 * Loads our structured Knowledge Base files (JSON + Markdown) from src/data/kb/.
 * Instead of splitting a 17-page PDF into blind vector chunks, this deterministic
 * loader fetches complete sections so pricing tables and schedules stay intact.
 */

import fs from "node:fs";
import path from "node:path";

export type KbSectionKey =
  | "offerings"
  | "programs"
  | "curriculum"
  | "founder_company"
  | "projects"
  | "alumni"
  | "talent_hunt"
  | "career_advice"
  | "policies";

const SECTION_FILES: Record<KbSectionKey, string> = {
  offerings: "offerings.md",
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

  const fileName = SECTION_FILES[key];
  const filePath = path.join(process.cwd(), "src", "data", "kb", fileName);
  const raw = fs.readFileSync(filePath, "utf8");

  // Compact JSON files once at load time to trim whitespace tokens with zero data loss
  let content = raw;
  if (fileName.endsWith(".json")) {
    try {
      content = JSON.stringify(JSON.parse(raw));
    } catch {
      content = raw;
    }
  }

  kbCache.set(key, content);
  return content;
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
 * Returns a warm, natural fallback reply without exposing internal jargon
 * ("Knowledge Base"): hands Alumnx gaps to support, and politely scopes off-topic asks.
 */
export function getAbstentionReply(isOffTopic = false): string {
  const rawPolicies = readSectionFromDisk("policies");
  try {
    const parsed = JSON.parse(rawPolicies) as {
      abstention_template?: string;
      off_topic_template?: string;
    };
    if (isOffTopic && parsed.off_topic_template) {
      return parsed.off_topic_template;
    }
    if (!isOffTopic && parsed.abstention_template) {
      return parsed.abstention_template;
    }
  } catch {
    // Fall back to safe hardcoded message if JSON is ever malformed
  }

  return isOffTopic
    ? "I'm sorry, I cannot help with that question—I'm here to assist with Alumnx AI Labs programs, career guidance, and job matching."
    : "I'm sorry, I do not have those details right now. Please feel free to reach out to the Alumnx team at support@alumnx.com or +91 99490 14298 (WhatsApp), and they'll be happy to help.";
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
