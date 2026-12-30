/**
 * What this file does:
 * Handles PDF and Word (.docx) resume uploads in chat (POST /api/resume):
 *   1. Validates size (<= 4 MB) and extracts candidate profile JSON
 *   2. Calls Alumnx Jobs MCP in parallel (search_jobs_by_resume + search_jobs_by_keyword)
 *   3. Re-ranks top matching roles with clear reasons & portal URLs
 *   4. Persists the resume profile on the conversation for follow-up questions
 */

import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { searchJobsByKeywordMcp, searchJobsByResumeMcp, type RawPortalJob } from "@/lib/mcp/alumnxClient";
import { parseResumeBuffer } from "@/lib/resume/parser";
import { rankJobsForProfile } from "@/lib/resume/ranker";
import {
  checkGlobalDailyCap,
  checkVisitorRateLimit,
  getSupabaseAdmin,
  recordStageUsageAndTotals,
} from "@/lib/supabase";
import type { StageUsageRecord } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }

    const formData = await req.formData();
    const visitorId = user.id;
    const rawConversationId = formData.get("conversationId");
    let conversationId = rawConversationId ? String(rawConversationId).trim() : undefined;
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please attach a PDF or Word (.docx) resume." }, { status: 400 });
    }

    const [rate, globalAllowed] = await Promise.all([
      checkVisitorRateLimit(visitorId),
      checkGlobalDailyCap(),
    ]);
    if (!rate.allowed || !globalAllowed) {
      return NextResponse.json(
        { error: "Request limit reached right now. Please try again later." },
        { status: 429 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const usageStages: StageUsageRecord[] = [];

    // Stage 1: Parse resume PDF/DOCX into structured skills & keywords
    const { profile, resumeSearchText, usage: parseUsage } = await parseResumeBuffer({
      fileName: file.name,
      mimeType: file.type,
      buffer,
    });
    usageStages.push(parseUsage);

    const supabase = getSupabaseAdmin();

    // Create conversation if user uploaded a resume as their very first action
    if (!conversationId) {
      const { data: created, error } = await supabase
        .from("conversations")
        .insert({
          visitor_id: visitorId,
          title: `Resume Match: ${file.name.slice(0, 32)}`,
        })
        .select("id")
        .single();

      if (error || !created) {
        throw new Error(`Could not create conversation: ${error?.message}`);
      }
      conversationId = created.id;
    }

    // Save the user's uploaded file bubble in chat history
    const { data: savedUserMsg, error: userErr } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        role: "user",
        content: `Uploaded resume: ${file.name}`,
        message_type: "resume_upload",
        question_category: "Job Opportunities",
        intent: "resume_upload",
        metadata: {
          fileName: file.name,
          fileSizeBytes: file.size,
        },
      })
      .select("*")
      .single();

    if (userErr || !savedUserMsg) {
      throw new Error(`Failed to save resume message: ${userErr?.message}`);
    }

    // Stage 2: Parallel MCP calls (search_jobs_by_resume + up to 2 keyword searches)
    const keywordsToSearch = profile.searchKeywords.slice(0, 2);
    const mcpCalls = [
      searchJobsByResumeMcp(resumeSearchText),
      ...keywordsToSearch.map((kw) => searchJobsByKeywordMcp(kw)),
    ];

    const settled = await Promise.allSettled(mcpCalls);
    const rawJobs: RawPortalJob[] = [];
    for (const outcome of settled) {
      if (outcome.status === "fulfilled") {
        rawJobs.push(...outcome.value);
      }
    }

    // Stage 3: Custom scoring, re-ranking, and match explanation
    const { rankedJobs, usage: rankUsage } = await rankJobsForProfile({
      profile,
      rawJobs,
      limit: 5,
    });
    if (rankUsage) {
      usageStages.push(rankUsage);
    }

    const assistantText =
      rankedJobs.length > 0
        ? `Thanks for sharing your resume! Based on your background (${profile.candidateSummary}), here are the top ${rankedJobs.length} matching opportunities on the Alumnx Jobs portal:`
        : `I analyzed your resume (${profile.candidateSummary}), but couldn't retrieve matching open roles from the Alumnx Jobs portal right now. You can browse all listings directly at https://alumnx.com/jobs or ask me which skills to highlight!`;

    const queryTokensIn = usageStages.reduce((sum, s) => sum + s.inputTokens, 0);
    const queryTokensOut = usageStages.reduce((sum, s) => sum + s.outputTokens, 0);
    const queryCostUsd = Number(usageStages.reduce((sum, s) => sum + s.costUsd, 0).toFixed(6));

    const initialSentiment = rankedJobs.length > 0 ? "happy" : "neutral";

    const { data: savedAssistantMsg, error: botErr } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        role: "assistant",
        content: assistantText,
        message_type: rankedJobs.length > 0 ? "job_recommendations" : "text",
        question_category: "Job Opportunities",
        intent: "resume_job_recommendations",
        ai_sentiment: initialSentiment,
        metadata: {
          jobs: rankedJobs,
          resumeProfile: profile,
          usageStages,
          queryTokensIn,
          queryTokensOut,
          queryCostUsd,
        },
      })
      .select("*")
      .single();

    if (botErr || !savedAssistantMsg) {
      throw new Error(`Failed to save job recommendation message: ${botErr?.message}`);
    }

    // Save extracted profile + baseline AI sentiment on the conversation
    await supabase
      .from("conversations")
      .update({
        active_resume_profile: profile,
        final_sentiment: initialSentiment,
        sentiment_source: "ai_evaluated",
      })
      .eq("id", conversationId);

    await recordStageUsageAndTotals({
      conversationId: conversationId!,
      messageId: savedAssistantMsg.id,
      stages: usageStages,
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
    console.error("Error in POST /api/resume:", err);
    const msg = err instanceof Error ? err.message : "Failed to process resume upload.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
