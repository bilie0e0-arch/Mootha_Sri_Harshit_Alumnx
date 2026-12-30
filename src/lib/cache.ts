/**
 * What this file does:
 * Lightweight Supabase TTL cache used to avoid paying LLM/MCP costs twice for:
 *   1. Identical first-turn FAQ questions (24-hour TTL)
 *   2. Identical Alumnx Jobs MCP keyword searches (15-minute TTL)
 * Fails safely (returns null) if the cache_entries table hasn't been created yet.
 */

import crypto from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase";

// Bump this version whenever KB files or responder prompts change so stale answers auto-expire
const KB_CACHE_VERSION = "v2";

export function buildCacheKey(prefix: string, rawInput: string): string {
  const normalized = rawInput.trim().toLowerCase().replace(/\s+/g, " ");
  const hash = crypto
    .createHash("sha256")
    .update(`${KB_CACHE_VERSION}:${normalized}`)
    .digest("hex")
    .slice(0, 24);
  return `${prefix}:${KB_CACHE_VERSION}:${hash}`;
}

export async function getCachedPayload<T>(cacheKey: string): Promise<T | null> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("cache_entries")
      .select("payload, expires_at")
      .eq("cache_key", cacheKey)
      .maybeSingle();

    if (error || !data) return null;
    if (new Date(data.expires_at).getTime() < Date.now()) {
      return null;
    }

    return data.payload as T;
  } catch {
    return null;
  }
}

export async function setCachedPayload(params: {
  cacheKey: string;
  cacheType: "kb_faq" | "mcp_keyword";
  payload: unknown;
  ttlMinutes: number;
}): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();
    const expiresAt = new Date(Date.now() + params.ttlMinutes * 60 * 1000).toISOString();

    await supabase.from("cache_entries").upsert({
      cache_key: params.cacheKey,
      cache_type: params.cacheType,
      payload: params.payload,
      expires_at: expiresAt,
    });
  } catch {
    // Cache failures should never break live chat or job search
  }
}
