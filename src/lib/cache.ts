/**
 * What this file does:
 * Two-layer TTL cache (fast L1 in-memory Map + persistent L2 Supabase cache_entries)
 * with automatic content-hash versioning:
 *   1. Context-free KB FAQs are cached permanently until KB files or prompts change (0 tokens)
 *   2. Alumnx Jobs MCP keyword searches use a short 15-minute TTL
 * Fails safely if the cache_entries table has not been created yet.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CLASSIFIER_SYSTEM_PROMPT } from "@/lib/agent/classifier";
import { RESPONDER_SYSTEM_PROMPT } from "@/lib/agent/responder";
import { getSupabaseAdmin } from "@/lib/supabase";

const MAX_MEMORY_ENTRIES = 200;
const PERMANENT_EXPIRY_ISO = "2099-12-31T23:59:59.000Z";
const PERMANENT_EXPIRY_MS = Date.parse(PERMANENT_EXPIRY_ISO);

/**
 * Automatically derives a short content hash from all KB files and prompt strings
 * so editing any fee, date, or rule invalidates stale FAQ cache entries on both
 * local Node and Vercel serverless builds.
 */
function computeContentCacheVersion(): string {
  try {
    const hash = crypto.createHash("sha256");
    const kbDir = path.join(process.cwd(), "src", "data", "kb");
    const files = fs.existsSync(kbDir) ? fs.readdirSync(kbDir).sort() : [];
    for (const file of files) {
      hash.update(file);
      hash.update(fs.readFileSync(path.join(kbDir, file), "utf8"));
    }

    hash.update(RESPONDER_SYSTEM_PROMPT);
    hash.update(CLASSIFIER_SYSTEM_PROMPT);

    return hash.digest("hex").slice(0, 12);
  } catch {
    return "v3";
  }
}

const KB_CACHE_VERSION = computeContentCacheVersion();

interface MemoryCacheEntry {
  payload: unknown;
  expiresAtMs: number;
}

const memoryCache = new Map<string, MemoryCacheEntry>();

function setMemoryCache(key: string, payload: unknown, expiresAtMs: number): void {
  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, { payload, expiresAtMs });
}

export function buildCacheKey(prefix: string, rawInput: string): string {
  const normalized = rawInput
    .trim()
    .toLowerCase()
    .replace(/[?!.,;:]+$/g, "")
    .replace(/\s+/g, " ");
  const hash = crypto
    .createHash("sha256")
    .update(`${KB_CACHE_VERSION}:${normalized}`)
    .digest("hex")
    .slice(0, 24);
  return `${prefix}:${KB_CACHE_VERSION}:${hash}`;
}

export async function getCachedPayload<T>(cacheKey: string): Promise<T | null> {
  // Fast L1 in-memory lookup (~0ms)
  const mem = memoryCache.get(cacheKey);
  if (mem) {
    if (mem.expiresAtMs > Date.now()) {
      return mem.payload as T;
    }
    memoryCache.delete(cacheKey);
  }

  // Fallback to persistent L2 Supabase cache
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("cache_entries")
      .select("payload, expires_at")
      .eq("cache_key", cacheKey)
      .maybeSingle();

    if (error || !data) return null;
    const expiresAtMs = new Date(data.expires_at).getTime();
    if (expiresAtMs < Date.now()) {
      return null;
    }

    setMemoryCache(cacheKey, data.payload, expiresAtMs);
    return data.payload as T;
  } catch {
    return null;
  }
}

export async function setCachedPayload(params: {
  cacheKey: string;
  cacheType: "kb_faq" | "mcp_keyword";
  payload: unknown;
  ttlMinutes: number | null;
}): Promise<void> {
  const expiresAtMs =
    params.ttlMinutes === null
      ? PERMANENT_EXPIRY_MS
      : Date.now() + params.ttlMinutes * 60 * 1000;
  setMemoryCache(params.cacheKey, params.payload, expiresAtMs);

  try {
    const supabase = getSupabaseAdmin();
    await supabase.from("cache_entries").upsert({
      cache_key: params.cacheKey,
      cache_type: params.cacheType,
      payload: params.payload,
      expires_at: new Date(expiresAtMs).toISOString(),
    });
  } catch {
    // Cache failures should never break live chat or job search
  }
}
