/**
 * What this file does:
 * Database persistence and cache-payload helpers for POST /api/chat:
 *   - Reconstructs a zero-token pipeline output on FAQ cache hits
 *   - Saves user + assistant messages, conversation running totals, and triggers
 *     non-blocking background telemetry (L2 FAQ cache, prior mood, stage logs)
 */

import type { runChatPipeline } from "@/lib/agent/pipeline";
import { setCachedPayload } from "@/lib/cache";
import { PRICING_VERSION } from "@/lib/pricing";
import { getSupabaseAdmin, insertStageUsageLogs } from "@/lib/supabase";
import type { ChatMessageRecord, ConversationRecord, RankedJobCard } from "@/types";

export interface CachedFaqEntry {
  replyText: string;
  category: string;
  intent: string;
  entities: string[];
  liveJobs: RankedJobCard[];
}

/** Builds a zero-token pipeline result when an exact FAQ cache match is found. */
export function buildCachedPipelineResult(
  cachedFaq: CachedFaqEntry
): Awaited<ReturnType<typeof runChatPipeline>> {
  return {
    replyText: cachedFaq.replyText,
    classification: {
      category: cachedFaq.category as ChatMessageRecord["question_category"] & string,
      intent: cachedFaq.intent,
      entities: cachedFaq.entities,
      relevant_kb_sections: [],
      answer_focus: "Answer directly.",
      abstention_mode: "none",
      requires_abstention: false,
      job_keyword_query: null,
      small_talk_reply: null,
      prior_turn_ai_sentiment: null,
      current_turn_ai_sentiment: "neutral",
    },
    retrievedSections: [],
    validation: { finalText: cachedFaq.replyText, passed: true, warnings: [] },
    liveJobs: cachedFaq.liveJobs ?? [],
    usageStages: [
      {
        stage: "faq_cache_hit",
        model: "cache",
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        latencyMs: 0,
      },
    ],
  };
}

/**
 * Persists user + assistant messages and updates conversation totals synchronously,
 * returning an async background callback for telemetry logs, prior mood, and L2 cache.
 */
export async function persistChatTurn(params: {
  conversation: ConversationRecord;
  message: string;
  result: Awaited<ReturnType<typeof runChatPipeline>>;
  cacheHit: boolean;
  faqCacheKey: string | null;
  needsPriorSentiment: boolean;
  lastAssistantMsg: ChatMessageRecord | undefined;
}): Promise<{
  updatedConversation: ConversationRecord;
  savedUserMsg: ChatMessageRecord;
  savedAssistantMsg: ChatMessageRecord;
  runBackgroundWork: () => Promise<void>;
}> {
  const supabase = getSupabaseAdmin();
  const { conversation, message, result, cacheHit, faqCacheKey } = params;

  const queryTokensIn = result.usageStages.reduce((sum, s) => sum + s.inputTokens, 0);
  const queryTokensOut = result.usageStages.reduce((sum, s) => sum + s.outputTokens, 0);
  const queryCostUsd = Number(
    result.usageStages.reduce((sum, s) => sum + s.costUsd, 0).toFixed(6)
  );

  const nowMs = Date.now();
  const userCreatedAt = new Date(nowMs).toISOString();
  const assistantCreatedAt = new Date(nowMs + 1).toISOString();

  const [userInsertRes, botInsertRes] = await Promise.all([
    supabase
      .from("messages")
      .insert({
        conversation_id: conversation.id,
        role: "user",
        content: message,
        message_type: "text",
        question_category: result.classification.category,
        intent: result.classification.intent,
        created_at: userCreatedAt,
      })
      .select("*")
      .single(),
    supabase
      .from("messages")
      .insert({
        conversation_id: conversation.id,
        role: "assistant",
        content: result.replyText,
        message_type: result.liveJobs.length > 0 ? "job_recommendations" : "text",
        question_category: result.classification.category,
        intent: result.classification.intent,
        ai_sentiment: result.classification.current_turn_ai_sentiment,
        created_at: assistantCreatedAt,
        metadata: {
          usageStages: result.usageStages,
          queryTokensIn,
          queryTokensOut,
          queryCostUsd,
          pricingVersion: PRICING_VERSION,
          cacheHit,
          ...(result.liveJobs.length > 0 ? { jobs: result.liveJobs } : {}),
        },
      })
      .select("*")
      .single(),
  ]);

  if (userInsertRes.error || !userInsertRes.data) {
    throw new Error(`Failed to save user message: ${userInsertRes.error?.message}`);
  }
  if (botInsertRes.error || !botInsertRes.data) {
    throw new Error(`Failed to save assistant message: ${botInsertRes.error?.message}`);
  }

  const savedUserMsg = userInsertRes.data as ChatMessageRecord;
  const savedAssistantMsg = botInsertRes.data as ChatMessageRecord;

  const conversationPatch: Record<string, unknown> = {};
  if (queryTokensIn > 0 || queryTokensOut > 0 || queryCostUsd > 0) {
    conversationPatch.total_input_tokens =
      (conversation.total_input_tokens ?? 0) + queryTokensIn;
    conversationPatch.total_output_tokens =
      (conversation.total_output_tokens ?? 0) + queryTokensOut;
    conversationPatch.total_cost_usd = Number(
      (Number(conversation.total_cost_usd ?? 0) + queryCostUsd).toFixed(6)
    );
  }
  if (conversation.sentiment_source !== "human_provided") {
    conversationPatch.final_sentiment = result.classification.current_turn_ai_sentiment;
    conversationPatch.sentiment_source = "ai_evaluated";
  }
  if (result.classification.entities.length > 0) {
    conversationPatch.active_entities = result.classification.entities;
  }

  let updatedConversation: ConversationRecord = conversation;
  if (Object.keys(conversationPatch).length > 0) {
    const { data: patched } = await supabase
      .from("conversations")
      .update({
        ...conversationPatch,
        updated_at: new Date().toISOString(),
      })
      .eq("id", conversation.id)
      .select("*")
      .single();
    if (patched) {
      updatedConversation = patched as ConversationRecord;
    }
  }

  const isSmallTalk =
    Boolean(result.classification.small_talk_reply) ||
    result.classification.intent === "greeting" ||
    result.classification.intent === "acknowledgement";

  const shouldWriteFaqCache =
    !cacheHit &&
    !isSmallTalk &&
    Boolean(faqCacheKey) &&
    result.validation.passed &&
    result.liveJobs.length === 0 &&
    result.classification.category !== "Job Opportunities";

  const cacheWritePromise =
    shouldWriteFaqCache && faqCacheKey
      ? setCachedPayload({
          cacheKey: faqCacheKey,
          cacheType: "kb_faq",
          payload: {
            replyText: result.replyText,
            category: result.classification.category,
            intent: result.classification.intent,
            entities: result.classification.entities,
            liveJobs: [],
          },
          ttlMinutes: null,
        })
      : Promise.resolve();

  const runBackgroundWork = async () => {
    try {
      await Promise.all([
        cacheWritePromise,
        params.needsPriorSentiment &&
        params.lastAssistantMsg &&
        result.classification.prior_turn_ai_sentiment
          ? supabase
              .from("messages")
              .update({ ai_sentiment: result.classification.prior_turn_ai_sentiment })
              .eq("id", params.lastAssistantMsg.id)
              .is("human_feedback", null)
          : Promise.resolve(),
        insertStageUsageLogs({
          conversationId: conversation.id,
          messageId: savedAssistantMsg.id,
          stages: result.usageStages,
        }),
      ]);
    } catch (bgErr) {
      console.error("Background telemetry write error:", bgErr);
    }
  };

  return {
    updatedConversation,
    savedUserMsg,
    savedAssistantMsg,
    runBackgroundWork,
  };
}
