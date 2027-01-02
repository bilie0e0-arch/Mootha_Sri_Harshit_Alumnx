/**
 * What this file does:
 * Handles PDF and Word (.docx) resume uploads in chat (POST /api/resume):
 *   1. Validates conversationId ownership, size (<= 4 MB), and file magic bytes
 *   2. Extracts candidate profile JSON in memory (zero permanent file storage)
 *   3. Runs parallel Alumnx Jobs MCP calls over 1 shared connection
 *   4. Ranks Top 5 roles deterministically and defers telemetry logs via after()
 */

import { after, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { searchJobsBatchMcp, type RawPortalJob } from "@/lib/mcp/alumnxClient";
import { PRICING_VERSION } from "@/lib/pricing";
import { parseResumeBuffer, validateResumeFile } from "@/lib/resume/parser";
import { rankJobsForProfile } from "@/lib/resume/ranker";
import {
  checkGlobalDailyCap,
  checkVisitorRateLimit,
  findActiveConversation,
  getSupabaseAdmin,
  insertStageUsageLogs,
} from "@/lib/supabase";
import type { ConversationRecord, StageUsageRecord } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const UuidSchema = z.string().uuid();

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }

    const formData = await req.formData();
    const visitorId = user.id;
    const rawConversationId = formData.get("conversationId");
    const trimmedConvId = rawConversationId ? String(rawConversationId).trim() : "";

    if (trimmedConvId && !UuidSchema.safeParse(trimmedConvId).success) {
      return NextResponse.json({ error: "Invalid conversationId." }, { status: 400 });
    }

    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please attach a PDF or Word (.docx) resume." }, { status: 400 });
    }

    // Validate size, format, and magic bytes before hitting DB rate limits or Gemini
    const buffer = Buffer.from(await file.arrayBuffer());
    try {
      validateResumeFile({ fileName: file.name, mimeType: file.type, buffer });
    } catch (validationErr) {
      const msg =
        validationErr instanceof Error ? validationErr.message : "Invalid resume file.";
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();

    // Check rate limits and verify existing active conversation ownership in parallel
    const [rate, globalAllowed, convMatch] = await Promise.all([
      checkVisitorRateLimit(visitorId),
      checkGlobalDailyCap(),
      trimmedConvId ? findActiveConversation(trimmedConvId, visitorId) : Promise.resolve(null),
    ]);

    if (!rate.allowed || !globalAllowed) {
      return NextResponse.json(
        { error: "Request limit reached right now. Please try again later." },
        { status: 429 }
      );
    }

    let existingConversation: ConversationRecord | null = null;
    if (trimmedConvId) {
      if (!convMatch) {
        return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
      }
      existingConversation = convMatch;
    }

    const usageStages: StageUsageRecord[] = [];

    // Stage 1: Parse resume PDF/DOCX into structured skills & keywords
    const { profile, resumeSearchText, usage: parseUsage } = await parseResumeBuffer({
      fileName: file.name,
      mimeType: file.type,
      buffer,
    });
    usageStages.push(parseUsage);

    // Stage 2: Parallel MCP calls over 1 shared session (resume + up to 2 cached keywords)
    let rawJobs: RawPortalJob[] = [];
    let persistKeywordCaches: () => Promise<void> = async () => undefined;
    try {
      const batch = await searchJobsBatchMcp(resumeSearchText, profile.searchKeywords.slice(0, 2));
      rawJobs = batch.jobs;
      persistKeywordCaches = batch.persistKeywordCaches;
    } catch {
      rawJobs = [];
    }

    // Stage 3: Deterministic 100-point scoring + concise match explanations
    const { rankedJobs, usage: rankUsage } = await rankJobsForProfile({
      profile,
      rawJobs,
      resumeSearchText,
      limit: 5,
    });
    if (rankUsage) {
      usageStages.push(rankUsage);
    }

    const assistantText =
      rankedJobs.length > 0
        ? `Thanks for sharing your resume! ${profile.candidateSummary} Here are the top ${rankedJobs.length} matching roles on the Alumnx Jobs portal:`
        : `I analyzed your resume. ${profile.candidateSummary} I couldn't retrieve matching open roles from the Alumnx Jobs portal right now — you can browse listings directly at https://alumnx.com/jobs or ask me which skills to highlight.`;

    const queryTokensIn = usageStages.reduce((sum, s) => sum + s.inputTokens, 0);
    const queryTokensOut = usageStages.reduce((sum, s) => sum + s.outputTokens, 0);
    const queryCostUsd = Number(usageStages.reduce((sum, s) => sum + s.costUsd, 0).toFixed(6));

    // Create new conversation if needed, preserving human_provided sentiment on existing threads
    const sentimentPatch =
      existingConversation?.sentiment_source === "human_provided"
        ? {}
        : { final_sentiment: "neutral", sentiment_source: "ai_evaluated" };

    const updatedTotals = {
      active_resume_profile: profile,
      total_input_tokens: (existingConversation?.total_input_tokens ?? 0) + queryTokensIn,
      total_output_tokens: (existingConversation?.total_output_tokens ?? 0) + queryTokensOut,
      total_cost_usd: Number(
        (Number(existingConversation?.total_cost_usd ?? 0) + queryCostUsd).toFixed(6)
      ),
      ...sentimentPatch,
      updated_at: new Date().toISOString(),
    };

    let conversation: ConversationRecord;
    if (existingConversation) {
      const { data: updated, error: updErr } = await supabase
        .from("conversations")
        .update(updatedTotals)
        .eq("id", existingConversation.id)
        .select("*")
        .single();
      if (updErr || !updated) {
        throw new Error(`Could not update conversation: ${updErr?.message}`);
      }
      conversation = updated as ConversationRecord;
    } else {
      const { data: created, error: createErr } = await supabase
        .from("conversations")
        .insert({
          visitor_id: visitorId,
          title: `Resume Match: ${file.name.slice(0, 32)}`,
          ...updatedTotals,
        })
        .select("*")
        .single();
      if (createErr || !created) {
        throw new Error(`Could not create conversation: ${createErr?.message}`);
      }
      conversation = created as ConversationRecord;
    }

    const nowMs = Date.now();
    const userCreatedAt = new Date(nowMs).toISOString();
    const assistantCreatedAt = new Date(nowMs + 1).toISOString();

    // Persist both chat bubbles in parallel (1ms offset guarantees user -> assistant order)
    const [userMsgRes, botMsgRes] = await Promise.all([
      supabase
        .from("messages")
        .insert({
          conversation_id: conversation.id,
          role: "user",
          content: `Uploaded resume: ${file.name}`,
          message_type: "resume_upload",
          question_category: "Job Opportunities",
          intent: "resume_upload",
          created_at: userCreatedAt,
          metadata: {
            fileName: file.name,
            fileSizeBytes: file.size,
          },
        })
        .select("*")
        .single(),
      supabase
        .from("messages")
        .insert({
          conversation_id: conversation.id,
          role: "assistant",
          content: assistantText,
          message_type: rankedJobs.length > 0 ? "job_recommendations" : "text",
          question_category: "Job Opportunities",
          intent: "resume_job_recommendations",
          ai_sentiment: "neutral",
          created_at: assistantCreatedAt,
          metadata: {
            jobs: rankedJobs,
            resumeProfile: profile,
            usageStages,
            queryTokensIn,
            queryTokensOut,
            queryCostUsd,
            pricingVersion: PRICING_VERSION,
          },
        })
        .select("*")
        .single(),
    ]);

    if (userMsgRes.error || !userMsgRes.data) {
      throw new Error(`Failed to save resume message: ${userMsgRes.error?.message}`);
    }
    if (botMsgRes.error || !botMsgRes.data) {
      throw new Error(`Failed to save job recommendation message: ${botMsgRes.error?.message}`);
    }

    // Defer usage log rows & L2 keyword cache writes so results reach the user immediately
    after(async () => {
      try {
        await Promise.all([
          persistKeywordCaches(),
          insertStageUsageLogs({
            conversationId: conversation.id,
            messageId: botMsgRes.data.id,
            stages: usageStages,
          }),
        ]);
      } catch (bgErr) {
        console.error("Background resume telemetry error:", bgErr);
      }
    });

    return NextResponse.json({
      conversation,
      userMessage: userMsgRes.data,
      assistantMessage: botMsgRes.data,
    });
  } catch (err) {
    console.error("Error in POST /api/resume:", err);
    const msg = err instanceof Error ? err.message : "Failed to process resume upload.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
