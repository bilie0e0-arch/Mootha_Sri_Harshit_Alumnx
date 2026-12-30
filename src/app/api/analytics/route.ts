/**
 * What this file does:
 * Aggregates all Scope 3 Analytics Dashboard metrics from Supabase (GET /api/analytics):
 *   - KPI totals (conversations, queries, tokens, cost)
 *   - 5 Question Categories breakdown
 *   - Sentiment Distribution (Happy / Neutral / Not happy)
 *   - Feedback Source split (Human Provided vs AI Evaluated, strictly separated)
 *   - Daily Token & Cost trend + Stage-wise cost summary
 *   - Recent Conversations table
 */

import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { QuestionCategory } from "@/types";

export const runtime = "nodejs";

const ALL_CATEGORIES: QuestionCategory[] = [
  "Programs & Courses",
  "Job Opportunities",
  "Admission & Cohorts",
  "Career Guidance",
  "Others",
];

export async function GET(req: Request) {
  try {
    // Only authenticated Alumnx Admin users can view cross-user analytics
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (user.role !== "admin") {
      return NextResponse.json(
        { error: "Admin access only. Regular users cannot view organization analytics." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const daysParam = Number(searchParams.get("days") ?? "30");
    const days = Number.isFinite(daysParam) && daysParam > 0 ? daysParam : 30;

    const cutoffIso =
      days >= 365
        ? new Date(0).toISOString()
        : new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const supabase = getSupabaseAdmin();

    // Fetch filtered conversations, messages, and stage usage logs in parallel
    const [convRes, msgRes, logRes] = await Promise.all([
      supabase
        .from("conversations")
        .select("*")
        .gte("created_at", cutoffIso)
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("messages")
        .select("*")
        .gte("created_at", cutoffIso)
        .order("created_at", { ascending: true })
        .limit(2000),
      supabase
        .from("llm_usage_logs")
        .select("*")
        .gte("created_at", cutoffIso)
        .order("created_at", { ascending: true })
        .limit(3000),
    ]);

    if (convRes.error) throw new Error(convRes.error.message);
    if (msgRes.error) throw new Error(msgRes.error.message);
    if (logRes.error) throw new Error(logRes.error.message);

    const conversations = convRes.data ?? [];
    const messages = msgRes.data ?? [];
    const logs = logRes.data ?? [];

    const userMessages = messages.filter((m) => m.role === "user");
    const assistantMessages = messages.filter((m) => m.role === "assistant");

    // 1. Top KPI metrics
    const totalConversations = conversations.length;
    const totalQueries = userMessages.length;
    const totalTokens = logs.reduce(
      (sum, l) => sum + (l.input_tokens ?? 0) + (l.output_tokens ?? 0),
      0
    );
    const estimatedCostUsd = Number(
      logs.reduce((sum, l) => sum + Number(l.cost_usd ?? 0), 0).toFixed(6)
    );

    // 2. Question Types distribution across the 5 buckets
    const categoryCounts = new Map<string, number>();
    for (const cat of ALL_CATEGORIES) categoryCounts.set(cat, 0);

    for (const m of userMessages) {
      const cat = ALL_CATEGORIES.includes(m.question_category as QuestionCategory)
        ? (m.question_category as QuestionCategory)
        : "Others";
      categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
    }

    const questionTypes = ALL_CATEGORIES.map((category) => {
      const count = categoryCounts.get(category) ?? 0;
      const percentage = totalQueries > 0 ? Math.round((count / totalQueries) * 100) : 0;
      return { category, count, percentage };
    });

    // 3. Sentiment & Feedback Source (strictly separate Human Provided vs AI Evaluated)
    let happyCount = 0;
    let neutralCount = 0;
    let notHappyCount = 0;
    let humanProvidedCount = 0;
    let aiEvaluatedCount = 0;

    for (const m of assistantMessages) {
      const effectiveSentiment = m.human_feedback ?? m.ai_sentiment;
      if (!effectiveSentiment) continue;

      if (m.human_feedback) {
        humanProvidedCount++;
      } else if (m.ai_sentiment) {
        aiEvaluatedCount++;
      }

      if (effectiveSentiment === "happy") happyCount++;
      else if (effectiveSentiment === "neutral") neutralCount++;
      else if (effectiveSentiment === "not_happy") notHappyCount++;
    }

    const totalRatedResponses = happyCount + neutralCount + notHappyCount;
    const sentimentDistribution = [
      {
        label: "Happy",
        key: "happy",
        count: happyCount,
        percentage: totalRatedResponses > 0 ? Math.round((happyCount / totalRatedResponses) * 100) : 0,
      },
      {
        label: "Neutral",
        key: "neutral",
        count: neutralCount,
        percentage: totalRatedResponses > 0 ? Math.round((neutralCount / totalRatedResponses) * 100) : 0,
      },
      {
        label: "Not happy",
        key: "not_happy",
        count: notHappyCount,
        percentage: totalRatedResponses > 0 ? Math.round((notHappyCount / totalRatedResponses) * 100) : 0,
      },
    ];

    const feedbackSources = [
      {
        label: "Human Provided",
        key: "human_provided",
        count: humanProvidedCount,
        percentage:
          totalRatedResponses > 0 ? Math.round((humanProvidedCount / totalRatedResponses) * 100) : 0,
      },
      {
        label: "AI Evaluated",
        key: "ai_evaluated",
        count: aiEvaluatedCount,
        percentage:
          totalRatedResponses > 0 ? Math.round((aiEvaluatedCount / totalRatedResponses) * 100) : 0,
      },
    ];

    // 4. Daily Token Usage & Cost Trend + Stage-Wise Breakdown
    const dailyMap = new Map<string, { date: string; tokens: number; costUsd: number }>();
    const stageMap = new Map<string, { stage: string; tokens: number; costUsd: number; calls: number }>();

    for (const log of logs) {
      const dayKey = String(log.created_at).slice(0, 10);
      const tokens = (log.input_tokens ?? 0) + (log.output_tokens ?? 0);
      const cost = Number(log.cost_usd ?? 0);

      const dayEntry = dailyMap.get(dayKey) ?? { date: dayKey, tokens: 0, costUsd: 0 };
      dayEntry.tokens += tokens;
      dayEntry.costUsd = Number((dayEntry.costUsd + cost).toFixed(6));
      dailyMap.set(dayKey, dayEntry);

      const stageKey = log.stage || "other";
      const stageEntry = stageMap.get(stageKey) ?? { stage: stageKey, tokens: 0, costUsd: 0, calls: 0 };
      stageEntry.tokens += tokens;
      stageEntry.costUsd = Number((stageEntry.costUsd + cost).toFixed(6));
      stageEntry.calls += 1;
      stageMap.set(stageKey, stageEntry);
    }

    const usageTrend = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const stageBreakdown = Array.from(stageMap.values()).sort((a, b) => b.costUsd - a.costUsd);

    // 5. Recent Conversations table (with first sample question, feedback, source, tokens, cost)
    const firstUserMsgByConv = new Map<string, string>();
    for (const m of userMessages) {
      if (!firstUserMsgByConv.has(m.conversation_id)) {
        firstUserMsgByConv.set(m.conversation_id, m.content);
      }
    }

    const recentConversations = conversations.slice(0, 15).map((conv) => ({
      id: conv.id,
      sampleQuestion: firstUserMsgByConv.get(conv.id) ?? conv.title,
      feedback: conv.final_sentiment ?? null,
      sentimentSource: conv.sentiment_source ?? null,
      tokensIn: conv.total_input_tokens ?? 0,
      tokensOut: conv.total_output_tokens ?? 0,
      costUsd: Number(conv.total_cost_usd ?? 0),
      updatedAt: conv.updated_at,
    }));

    return NextResponse.json({
      kpis: {
        totalConversations,
        totalQueries,
        totalTokens,
        estimatedCostUsd,
        totalRatedResponses,
      },
      questionTypes,
      sentimentDistribution,
      feedbackSources,
      usageTrend,
      stageBreakdown,
      recentConversations,
    });
  } catch (err) {
    console.error("Error in GET /api/analytics:", err);
    return NextResponse.json({ error: "Failed to load analytics data." }, { status: 500 });
  }
}
