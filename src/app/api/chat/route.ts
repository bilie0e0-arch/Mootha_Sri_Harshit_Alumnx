/**
 * What this file does:
 * Cleanly orchestrates POST /api/chat requests:
 *   - Enforces auth session, per-user rate limit, and global daily cap
 *   - Resolves permanent content-hashed FAQ cache hits
 *   - Streams live SSE token events (with Stage 4 safety replacement) or returns JSON
 */

import { after, NextResponse } from "next/server";
import { z } from "zod";
import { runChatPipeline } from "@/lib/agent/pipeline";
import { getSessionUser } from "@/lib/auth";
import { buildCacheKey, getCachedPayload } from "@/lib/cache";
import {
  buildCachedPipelineResult,
  persistChatTurn,
  type CachedFaqEntry,
} from "@/lib/chatPersistence";
import { searchJobsByKeywordMcp } from "@/lib/mcp/alumnxClient";
import {
  checkGlobalDailyCap,
  checkVisitorRateLimit,
  findActiveConversation,
  getSupabaseAdmin,
} from "@/lib/supabase";
import type { ChatMessageRecord, ConversationRecord, RankedJobCard } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const ChatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2000),
  stream: z.boolean().optional(),
});

async function runOptionalJobSearch(keyword: string): Promise<RankedJobCard[]> {
  if (!process.env.ALUMNX_MCP_URL) return [];
  const raw = await searchJobsByKeywordMcp(keyword);
  return raw.slice(0, 5).map((j) => ({
    id: j.id,
    title: j.title,
    company: j.company,
    location: j.location,
    url: j.url,
    matchScore: null,
    matchedSkills: j.skills.slice(0, 4),
    missingSkills: [],
    reason: j.description ? j.description.slice(0, 140) : `Found for "${keyword}".`,
  }));
}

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
    const { message, stream: wantsStream } = parsed.data;
    let { conversationId } = parsed.data;
    const supabase = getSupabaseAdmin();

    // Check rate limits and load existing active conversation + history in parallel
    const [rate, globalAllowed, existingConv, priorResult] = await Promise.all([
      checkVisitorRateLimit(visitorId),
      checkGlobalDailyCap(),
      conversationId ? findActiveConversation(conversationId, visitorId) : Promise.resolve(null),
      conversationId
        ? supabase
            .from("messages")
            .select("*")
            .eq("conversation_id", conversationId)
            .order("created_at", { ascending: true })
            .limit(20)
        : Promise.resolve(null),
    ]);

    if (!rate.allowed || !globalAllowed) {
      return NextResponse.json(
        { error: "Message limit reached right now. Please try again later." },
        { status: 429 }
      );
    }

    let conversation: ConversationRecord;
    let priorMessages: ChatMessageRecord[] = [];

    if (conversationId) {
      if (!existingConv) {
        return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
      }
      conversation = existingConv;
      priorMessages = (priorResult?.data ?? []) as ChatMessageRecord[];
    } else {
      const title = message.length > 48 ? `${message.slice(0, 45)}...` : message;
      const { data, error } = await supabase
        .from("conversations")
        .insert({ visitor_id: visitorId, title })
        .select("*")
        .single();

      if (error || !data) {
        throw new Error(`Could not create conversation: ${error?.message}`);
      }
      conversation = data as ConversationRecord;
      conversationId = conversation.id;
    }

    const recentHistory = priorMessages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const lastAssistantMsg = [...priorMessages].reverse().find((m) => m.role === "assistant");
    const needsPriorSentiment = Boolean(lastAssistantMsg && !lastAssistantMsg.human_feedback);

    const hasSubstantiveHistory = priorMessages.some(
      (m) => m.intent !== "greeting" && m.intent !== "acknowledgement"
    );
    const canUseFaqCache = !hasSubstantiveHistory && !conversation.active_resume_profile;
    const faqCacheKey = canUseFaqCache ? buildCacheKey("kb_faq", message) : null;
    const cachedFaq = faqCacheKey ? await getCachedPayload<CachedFaqEntry>(faqCacheKey) : null;

    if (wantsStream) {
      let resolveBgTask: ((task: () => Promise<void>) => void) | null = null;
      const bgTaskPromise = new Promise<() => Promise<void>>((resolve) => {
        resolveBgTask = resolve;
      });

      after(async () => {
        const task = await bgTaskPromise;
        await task();
      });

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const sendEvent = (payload: Record<string, unknown>) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
          };

          try {
            let result: Awaited<ReturnType<typeof runChatPipeline>>;
            let cacheHit = false;
            let streamedRaw = "";

            if (cachedFaq) {
              cacheHit = true;
              result = buildCachedPipelineResult(cachedFaq);
              sendEvent({ type: "delta", text: result.replyText });
              streamedRaw = result.replyText;
            } else {
              result = await runChatPipeline({
                userMessage: message,
                recentHistory,
                activeEntities: conversation.active_entities ?? [],
                activeResumeProfile: conversation.active_resume_profile ?? null,
                evaluatePriorSentiment: needsPriorSentiment,
                optionalJobSearch: runOptionalJobSearch,
                onStageStatus: (text) => sendEvent({ type: "status", text }),
                onTextDelta: (chunkText) => {
                  streamedRaw += chunkText;
                  sendEvent({ type: "delta", text: chunkText });
                },
              });
            }

            if (result.replyText !== streamedRaw.trim()) {
              sendEvent({ type: "replace", text: result.replyText });
            }

            const persisted = await persistChatTurn({
              conversation,
              message,
              result,
              cacheHit,
              faqCacheKey,
              needsPriorSentiment,
              lastAssistantMsg,
            });

            resolveBgTask?.(persisted.runBackgroundWork);

            sendEvent({
              type: "done",
              conversation: persisted.updatedConversation,
              userMessage: persisted.savedUserMsg,
              assistantMessage: persisted.savedAssistantMsg,
            });
          } catch (err) {
            console.error("Streaming chat error:", err);
            resolveBgTask?.(async () => undefined);
            sendEvent({
              type: "error",
              error: "Something went wrong while processing your message.",
            });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    const cacheHit = Boolean(cachedFaq);
    const result = cachedFaq
      ? buildCachedPipelineResult(cachedFaq)
      : await runChatPipeline({
          userMessage: message,
          recentHistory,
          activeEntities: conversation.active_entities ?? [],
          activeResumeProfile: conversation.active_resume_profile ?? null,
          evaluatePriorSentiment: needsPriorSentiment,
          optionalJobSearch: runOptionalJobSearch,
        });

    const persisted = await persistChatTurn({
      conversation,
      message,
      result,
      cacheHit,
      faqCacheKey,
      needsPriorSentiment,
      lastAssistantMsg,
    });

    after(persisted.runBackgroundWork);

    return NextResponse.json({
      conversation: persisted.updatedConversation,
      userMessage: persisted.savedUserMsg,
      assistantMessage: persisted.savedAssistantMsg,
    });
  } catch (err) {
    console.error("Error in POST /api/chat:", err);
    return NextResponse.json(
      { error: "Something went wrong while processing your message." },
      { status: 500 }
    );
  }
}
