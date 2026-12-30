/**
 * What this file does:
 * Handles incoming chat messages (POST /api/chat):
 *   - Validates input and checks lightweight per-visitor rate limits
 *   - Loads or creates the persistent conversation in Supabase
 *   - Saves AI-evaluated sentiment on the previous assistant turn (never overwriting human clicks)
 *   - Runs our 4-stage pipeline and records stage-wise tokens & USD cost
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { runChatPipeline } from "@/lib/agent/pipeline";
import { getSessionUser } from "@/lib/auth";
import { buildCacheKey, getCachedPayload, setCachedPayload } from "@/lib/cache";
import { searchJobsByKeywordMcp } from "@/lib/mcp/alumnxClient";
import {
  checkGlobalDailyCap,
  checkVisitorRateLimit,
  getSupabaseAdmin,
  recordStageUsageAndTotals,
} from "@/lib/supabase";
import type { ChatMessageRecord, ConversationRecord, RankedJobCard } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const ChatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2000),
});

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }

    const body = await req.json();
    const parsed = ChatRequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload. Message must be between 1 and 2,000 characters." },
        { status: 400 }
      );
    }

    const visitorId = user.id;
    const { message } = parsed.data;
    let { conversationId } = parsed.data;

    // Protect free Gemini API credits with both per-user and global daily caps
    const [rate, globalAllowed] = await Promise.all([
      checkVisitorRateLimit(visitorId),
      checkGlobalDailyCap(),
    ]);
    if (!rate.allowed || !globalAllowed) {
      return NextResponse.json(
        { error: "Message limit reached right now. Please try again later." },
        { status: 429 }
      );
    }

    const supabase = getSupabaseAdmin();

    // 1. Load existing conversation or create a fresh one
    let conversation: ConversationRecord;
    if (conversationId) {
      const { data, error } = await supabase
        .from("conversations")
        .select("*")
        .eq("id", conversationId)
        .eq("visitor_id", visitorId)
        .single();

      if (error || !data) {
        return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
      }
      conversation = data as ConversationRecord;
    } else {
      const title = message.length > 48 ? `${message.slice(0, 45)}...` : message;
      const { data, error } = await supabase
        .from("conversations")
        .insert({
          visitor_id: visitorId,
          title,
        })
        .select("*")
        .single();

      if (error || !data) {
        throw new Error(`Could not create conversation: ${error?.message}`);
      }
      conversation = data as ConversationRecord;
      conversationId = conversation.id;
    }

    // 2. Fetch recent turns so follow-up questions keep full context
    const { data: priorRows } = await supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true })
      .limit(20);

    const priorMessages = (priorRows ?? []) as ChatMessageRecord[];
    const recentHistory = priorMessages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    // Check if the last assistant message still needs AI-inferred sentiment
    const lastAssistantMsg = [...priorMessages].reverse().find((m) => m.role === "assistant");
    const needsPriorSentiment = Boolean(
      lastAssistantMsg && !lastAssistantMsg.human_feedback && !lastAssistantMsg.ai_sentiment
    );

    // 3. Check 24-hour FAQ cache for clean first-turn KB questions (0 tokens, <100ms)
    const canUseFaqCache = priorMessages.length === 0 && !conversation.active_resume_profile;
    const faqCacheKey = canUseFaqCache ? buildCacheKey("kb_faq", message) : null;

    interface CachedFaqEntry {
      replyText: string;
      category: string;
      intent: string;
      entities: string[];
      liveJobs: RankedJobCard[];
    }

    const cachedFaq = faqCacheKey ? await getCachedPayload<CachedFaqEntry>(faqCacheKey) : null;

    let result: Awaited<ReturnType<typeof runChatPipeline>>;
    let cacheHit = false;

    if (cachedFaq) {
      cacheHit = true;
      result = {
        replyText: cachedFaq.replyText,
        classification: {
          category: cachedFaq.category as ChatMessageRecord["question_category"] & string,
          intent: cachedFaq.intent,
          entities: cachedFaq.entities,
          relevant_kb_sections: [],
          requires_abstention: false,
          job_keyword_query: null,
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
    } else {
      // Run the 4-stage pipeline (with optional live MCP keyword search for job queries)
      result = await runChatPipeline({
        userMessage: message,
        recentHistory,
        activeEntities: conversation.active_entities ?? [],
        activeResumeProfile: conversation.active_resume_profile ?? null,
        evaluatePriorSentiment: needsPriorSentiment,
        optionalJobSearch: async (keyword: string): Promise<RankedJobCard[]> => {
          if (!process.env.ALUMNX_MCP_URL) return [];
          const raw = await searchJobsByKeywordMcp(keyword);
          return raw.slice(0, 5).map((j) => ({
            id: j.id,
            title: j.title,
            company: j.company,
            location: j.location,
            url: j.url,
            matchScore: 85,
            matchedSkills: j.skills.slice(0, 4),
            missingSkills: [],
            reason: j.description ? j.description.slice(0, 140) : `Found for "${keyword}".`,
          }));
        },
      });

      // Cache clean first-turn KB replies for 24h (skip live job searches so jobs stay fresh)
      if (
        faqCacheKey &&
        result.validation.passed &&
        result.liveJobs.length === 0 &&
        result.classification.category !== "Job Opportunities"
      ) {
        await setCachedPayload({
          cacheKey: faqCacheKey,
          cacheType: "kb_faq",
          payload: {
            replyText: result.replyText,
            category: result.classification.category,
            intent: result.classification.intent,
            entities: result.classification.entities,
            liveJobs: [],
          },
          ttlMinutes: 24 * 60,
        });
      }
    }

    // 4. If user didn't give explicit feedback on the previous turn, save AI mood guess separately
    if (needsPriorSentiment && lastAssistantMsg && result.classification.prior_turn_ai_sentiment) {
      const inferred = result.classification.prior_turn_ai_sentiment;
      await supabase
        .from("messages")
        .update({ ai_sentiment: inferred })
        .eq("id", lastAssistantMsg.id)
        .is("human_feedback", null);

      // Update conversation-level sentiment only if human feedback hasn't already set it
      if (conversation.sentiment_source !== "human_provided") {
        await supabase
          .from("conversations")
          .update({
            final_sentiment: inferred,
            sentiment_source: "ai_evaluated",
          })
          .eq("id", conversationId);
      }
    }

    // 5. Save the user's message with its detected category and sub-intent
    const { data: savedUserMsg, error: userInsertErr } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        role: "user",
        content: message,
        message_type: "text",
        question_category: result.classification.category,
        intent: result.classification.intent,
      })
      .select("*")
      .single();

    if (userInsertErr || !savedUserMsg) {
      throw new Error(`Failed to save user message: ${userInsertErr?.message}`);
    }

    // Compute query-level token and cost summary across all stages for this turn
    const queryTokensIn = result.usageStages.reduce((sum, s) => sum + s.inputTokens, 0);
    const queryTokensOut = result.usageStages.reduce((sum, s) => sum + s.outputTokens, 0);
    const queryCostUsd = Number(
      result.usageStages.reduce((sum, s) => sum + s.costUsd, 0).toFixed(6)
    );

    // 6. Save the assistant's grounded response with baseline AI sentiment
    // (refined on the next turn if user replies, or overridden if human clicks feedback)
    const { data: savedAssistantMsg, error: botInsertErr } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        role: "assistant",
        content: result.replyText,
        message_type: result.liveJobs.length > 0 ? "job_recommendations" : "text",
        question_category: result.classification.category,
        intent: result.classification.intent,
        ai_sentiment: result.classification.current_turn_ai_sentiment,
        metadata: {
          usageStages: result.usageStages,
          queryTokensIn,
          queryTokensOut,
          queryCostUsd,
          cacheHit,
          ...(result.liveJobs.length > 0 ? { jobs: result.liveJobs } : {}),
        },
      })
      .select("*")
      .single();

    if (botInsertErr || !savedAssistantMsg) {
      throw new Error(`Failed to save assistant message: ${botInsertErr?.message}`);
    }

    // Set conversation-level AI sentiment if human hasn't explicitly rated this chat yet
    if (conversation.sentiment_source !== "human_provided") {
      await supabase
        .from("conversations")
        .update({
          final_sentiment: result.classification.current_turn_ai_sentiment,
          sentiment_source: "ai_evaluated",
        })
        .eq("id", conversationId);
    }

    // 7. Save active entities for future follow-ups + update conversation totals
    if (result.classification.entities.length > 0) {
      await supabase
        .from("conversations")
        .update({ active_entities: result.classification.entities })
        .eq("id", conversationId);
    }

    await recordStageUsageAndTotals({
      conversationId,
      messageId: savedAssistantMsg.id,
      stages: result.usageStages,
    });

    const { data: updatedConversation } = await supabase
      .from("conversations")
      .select("*")
      .eq("id", conversationId)
      .single();

    return NextResponse.json({
      conversation: updatedConversation,
      userMessage: savedUserMsg,
      assistantMessage: savedAssistantMsg,
    });
  } catch (err) {
    console.error("Error in POST /api/chat:", err);
    return NextResponse.json(
      { error: "Something went wrong while processing your message." },
      { status: 500 }
    );
  }
}
