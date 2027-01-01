/**
 * What this file does:
 * Creates a server-side Supabase client over HTTPS (preventing serverless TCP
 * connection exhaustion on Vercel) and provides clean helpers to record stage-wise
 * token/cost logs, update conversation totals, and guard against request spam.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ConversationRecord, StageUsageRecord } from "@/types";

let cachedSupabase: SupabaseClient | null = null;

/**
 * Returns the server-side Supabase client using the service role key.
 * Must only be imported inside API routes or server modules.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (cachedSupabase) return cachedSupabase;

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable.");
  }

  cachedSupabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return cachedSupabase;
}

/**
 * Inserts stage-wise token/cost rows into llm_usage_logs (used both directly
 * and from non-blocking Next.js after() callbacks).
 */
export async function insertStageUsageLogs(params: {
  conversationId: string;
  messageId: string | null;
  stages: StageUsageRecord[];
}): Promise<void> {
  if (params.stages.length === 0) return;

  const supabase = getSupabaseAdmin();
  const rows = params.stages.map((s) => ({
    conversation_id: params.conversationId,
    message_id: params.messageId,
    stage: s.stage,
    model: s.model,
    input_tokens: s.inputTokens,
    output_tokens: s.outputTokens,
    cost_usd: s.costUsd,
    latency_ms: s.latencyMs,
  }));

  const { error } = await supabase.from("llm_usage_logs").insert(rows);
  if (error) {
    throw new Error(`Failed to write llm_usage_logs: ${error.message}`);
  }
}

function isMissingSoftDeleteCol(error: { code?: string; message?: string } | null): boolean {
  return Boolean(
    error && (error.code === "42703" || error.message?.includes("deleted_by_user_at"))
  );
}

/** Fetches one non-deleted conversation owned by visitorId (handles pre-migration DBs safely). */
export async function findActiveConversation(
  conversationId: string,
  visitorId: string
): Promise<ConversationRecord | null> {
  const supabase = getSupabaseAdmin();
  const res = await supabase
    .from("conversations")
    .select("*")
    .eq("id", conversationId)
    .eq("visitor_id", visitorId)
    .is("deleted_by_user_at", null)
    .maybeSingle();

  if (isMissingSoftDeleteCol(res.error)) {
    const fallback = await supabase
      .from("conversations")
      .select("*")
      .eq("id", conversationId)
      .eq("visitor_id", visitorId)
      .maybeSingle();
    return (fallback.data as ConversationRecord | null) ?? null;
  }

  return (res.data as ConversationRecord | null) ?? null;
}

/** Lists active sidebar conversations owned by visitorId, excluding soft-deleted threads. */
export async function listActiveConversations(
  visitorId: string
): Promise<ConversationRecord[]> {
  const supabase = getSupabaseAdmin();
  const res = await supabase
    .from("conversations")
    .select("*")
    .eq("visitor_id", visitorId)
    .is("deleted_by_user_at", null)
    .order("updated_at", { ascending: false })
    .limit(50);

  if (isMissingSoftDeleteCol(res.error)) {
    const fallback = await supabase
      .from("conversations")
      .select("*")
      .eq("visitor_id", visitorId)
      .order("updated_at", { ascending: false })
      .limit(50);
    if (fallback.error) throw new Error(fallback.error.message);
    return (fallback.data as ConversationRecord[] | null) ?? [];
  }

  if (res.error) throw new Error(res.error.message);
  return (res.data as ConversationRecord[] | null) ?? [];
}

/** Soft-deletes a conversation, scrubs resume PII, and preserves usage/analytics rows. */
export async function softDeleteConversation(
  conversationId: string,
  visitorId: string
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const updRes = await supabase
    .from("conversations")
    .update({
      deleted_by_user_at: new Date().toISOString(),
      active_resume_profile: null,
      active_entities: [],
    })
    .eq("id", conversationId)
    .eq("visitor_id", visitorId);

  if (isMissingSoftDeleteCol(updRes.error)) {
    const delRes = await supabase
      .from("conversations")
      .delete()
      .eq("id", conversationId)
      .eq("visitor_id", visitorId);
    if (delRes.error) throw new Error(delRes.error.message);
    return;
  }

  if (updRes.error) throw new Error(updRes.error.message);

  // Scrub stored resume attachment metadata while preserving message category and sentiment
  await supabase
    .from("messages")
    .update({ content: "Deleted resume upload", metadata: {} })
    .eq("conversation_id", conversationId)
    .eq("message_type", "resume_upload");
}

/**
 * Lightweight 1-hour sliding window rate limit per visitor stored in Postgres.
 * Protects free Gemini credits from accidental infinite loops or spam on live URL.
 */
export async function checkVisitorRateLimit(
  visitorId: string,
  maxRequestsPerHour = 40
): Promise<{ allowed: boolean; remaining: number }> {
  const supabase = getSupabaseAdmin();
  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);

  const { data: existing } = await supabase
    .from("rate_limits")
    .select("visitor_id, window_start, request_count")
    .eq("visitor_id", visitorId)
    .maybeSingle();

  // Start a fresh window if visitor is new or the 1-hour window expired
  if (!existing || new Date(existing.window_start) < oneHourAgo) {
    await supabase.from("rate_limits").upsert({
      visitor_id: visitorId,
      window_start: now.toISOString(),
      request_count: 1,
    });
    return { allowed: true, remaining: maxRequestsPerHour - 1 };
  }

  if (existing.request_count >= maxRequestsPerHour) {
    return { allowed: false, remaining: 0 };
  }

  await supabase
    .from("rate_limits")
    .update({ request_count: existing.request_count + 1 })
    .eq("visitor_id", visitorId);

  return {
    allowed: true,
    remaining: Math.max(0, maxRequestsPerHour - (existing.request_count + 1)),
  };
}

/**
 * Global 24-hour cap across ALL accounts (protects credits even if strangers
 * create multiple registered or guest accounts).
 */
export async function checkGlobalDailyCap(maxRequestsPerDay = 600): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const globalKey = "__global_daily__";

  const { data: existing } = await supabase
    .from("rate_limits")
    .select("visitor_id, window_start, request_count")
    .eq("visitor_id", globalKey)
    .maybeSingle();

  if (!existing || new Date(existing.window_start) < oneDayAgo) {
    await supabase.from("rate_limits").upsert({
      visitor_id: globalKey,
      window_start: now.toISOString(),
      request_count: 1,
    });
    return true;
  }

  if (existing.request_count >= maxRequestsPerDay) {
    return false;
  }

  await supabase
    .from("rate_limits")
    .update({ request_count: existing.request_count + 1 })
    .eq("visitor_id", globalKey);

  return true;
}

/**
 * Auth brute-force limiter (reuses rate_limits with a 15-minute window)
 * to protect /api/auth/login and /api/auth/register from automated abuse.
 */
export async function checkAuthRateLimit(
  identifier: string,
  maxAttempts = 15,
  windowMinutes = 15
): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMinutes * 60 * 1000);
  const key = `auth:${identifier.toLowerCase().slice(0, 100)}`;

  const { data: existing } = await supabase
    .from("rate_limits")
    .select("visitor_id, window_start, request_count")
    .eq("visitor_id", key)
    .maybeSingle();

  if (!existing || new Date(existing.window_start) < cutoff) {
    await supabase.from("rate_limits").upsert({
      visitor_id: key,
      window_start: now.toISOString(),
      request_count: 1,
    });
    return true;
  }

  if (existing.request_count >= maxAttempts) {
    return false;
  }

  await supabase
    .from("rate_limits")
    .update({ request_count: existing.request_count + 1 })
    .eq("visitor_id", key);

  return true;
}
