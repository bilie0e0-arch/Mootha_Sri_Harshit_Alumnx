/**
 * What this file does:
 * Creates a server-side Supabase client over HTTPS (preventing serverless TCP
 * connection exhaustion on Vercel) and provides clean helpers to record stage-wise
 * token/cost logs, update conversation totals, and guard against request spam.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { StageUsageRecord } from "@/types";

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
 * Saves every Gemini stage's token usage and USD cost into llm_usage_logs,
 * and increments the parent conversation's running totals.
 */
export async function recordStageUsageAndTotals(params: {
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

  const { error: logError } = await supabase.from("llm_usage_logs").insert(rows);
  if (logError) {
    throw new Error(`Failed to write llm_usage_logs: ${logError.message}`);
  }

  // Sum all logs for this conversation so totals are always 100% consistent
  const { data: allLogs, error: sumError } = await supabase
    .from("llm_usage_logs")
    .select("input_tokens, output_tokens, cost_usd")
    .eq("conversation_id", params.conversationId);

  if (sumError) {
    throw new Error(`Failed to read usage totals: ${sumError.message}`);
  }

  const totalInput = (allLogs ?? []).reduce((acc, r) => acc + (r.input_tokens ?? 0), 0);
  const totalOutput = (allLogs ?? []).reduce((acc, r) => acc + (r.output_tokens ?? 0), 0);
  const totalCost = (allLogs ?? []).reduce((acc, r) => acc + Number(r.cost_usd ?? 0), 0);

  const { error: updateError } = await supabase
    .from("conversations")
    .update({
      total_input_tokens: totalInput,
      total_output_tokens: totalOutput,
      total_cost_usd: Number(totalCost.toFixed(6)),
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.conversationId);

  if (updateError) {
    throw new Error(`Failed to update conversation totals: ${updateError.message}`);
  }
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
