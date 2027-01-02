/**
 * Pure aggregation helpers that transform Supabase conversation, message,
 * and LLM usage rows into the Scope 3 Admin Analytics payload.
 */

import type { QuestionCategory } from "@/types";

const IST_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const ALL_CATEGORIES: QuestionCategory[] = [
  "Programs & Courses",
  "Job Opportunities",
  "Admission & Cohorts",
  "Career Guidance",
  "Others",
];

/** Formats an ISO timestamp into an Asia/Kolkata calendar date key (YYYY-MM-DD). */
function toIstDayKey(isoString: string): string {
  try {
    return IST_DATE_FORMATTER.format(new Date(isoString));
  } catch {
    return String(isoString).slice(0, 10);
  }
}

function toSafeCategory(value: unknown): QuestionCategory {
  return ALL_CATEGORIES.includes(value as QuestionCategory)
    ? (value as QuestionCategory)
    : "Others";
}

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

const INTENT_TOPIC_RULES: Array<{ test: RegExp; label: string }> = [
  { test: /^(company_overview|list_offerings|offerings_overview|company_mission)$/, label: "Company & Offerings" },
  { test: /(pricing|plan_comparison|fee)/, label: "Program Pricing & Fees" },
  { test: /(curriculum|capstone|demo_day)/, label: "Curriculum & Capstone" },
  { test: /(schedule|cohort_dates|timing)/, label: "Dates & Daily Schedule" },
  { test: /mentorship/, label: "Personalised AI Mentorship" },
  { test: /talent_hunt/, label: "FDE Talent Hunt" },
  { test: /(resume|job_search|jobs_board)/, label: "Resume & Job Matching" },
  { test: /(career|fde_role|alumni|job_guarantee)/, label: "Career Guidance & Alumni" },
  { test: /(founder|contact|project)/, label: "Founder, Projects & Contact" },
  { test: /(emi|discount|refund|application|enrollment|scholarship|corporate|policy|language|attendance|dummy_trap)/, label: "Policy & Enrollment Gaps" },
  { test: /^out_of_domain$/, label: "Off-Topic Queries" },
  { test: /(program_details|program_inquiry|accelerator)/, label: "AI FDE Accelerator" },
];

const CATEGORY_DEFAULT_TOPIC: Record<QuestionCategory, string> = {
  "Programs & Courses": "AI FDE Accelerator",
  "Admission & Cohorts": "Program Pricing & Fees",
  "Job Opportunities": "Resume & Job Matching",
  "Career Guidance": "Career Guidance & Alumni",
  "Others": "Company & Offerings",
};

/** Maps every query strictly into 1 of 12 fixed canonical topics (zero invented labels). */
function resolveTopicLabel(rawIntent: unknown, category: QuestionCategory): string {
  const intent = String(rawIntent ?? "").trim().toLowerCase();
  if (intent) {
    for (const rule of INTENT_TOPIC_RULES) {
      if (rule.test.test(intent)) return rule.label;
    }
  }
  return CATEGORY_DEFAULT_TOPIC[category];
}

/** Aggregates raw database rows into KPIs, breakdowns, trends, and table rows. */
export function buildAnalyticsSummary(params: {
  conversations: Array<Record<string, unknown>>;
  messages: Array<Record<string, unknown>>;
  logs: Array<Record<string, unknown>>;
}) {
  const { conversations, messages, logs } = params;
  const userMessages = messages.filter((m) => m.role === "user");
  const assistantMessages = messages.filter((m) => m.role === "assistant");

  const totalConversations = conversations.length;
  const totalQueries = userMessages.length;
  const totalTokens = logs.reduce(
    (sum, l) => sum + Number(l.input_tokens ?? 0) + Number(l.output_tokens ?? 0),
    0
  );
  const estimatedCostUsd = Number(
    logs.reduce((sum, l) => sum + Number(l.cost_usd ?? 0), 0).toFixed(6)
  );

  // Categorize user queries and count greetings vs off-topic vs resume uploads
  const categoryCounts = new Map<string, number>();
  const categorySentimentMap = new Map<
    string,
    { happy: number; neutral: number; not_happy: number }
  >();
  for (const cat of ALL_CATEGORIES) {
    categoryCounts.set(cat, 0);
    categorySentimentMap.set(cat, { happy: 0, neutral: 0, not_happy: 0 });
  }

  let smallTalkQueries = 0;
  let outOfDomainQueries = 0;
  let resumeUploads = 0;

  for (const m of userMessages) {
    const cat = toSafeCategory(m.question_category);
    categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
    if (m.intent === "greeting" || m.intent === "acknowledgement") smallTalkQueries++;
    else if (m.intent === "out_of_domain") outOfDomainQueries++;
    if (m.message_type === "resume_upload") resumeUploads++;
  }

  const substantiveQueries = Math.max(0, totalQueries - smallTalkQueries - outOfDomainQueries);
  const questionTypes = ALL_CATEGORIES.map((category) => {
    const count = categoryCounts.get(category) ?? 0;
    return { category, count, percentage: pct(count, totalQueries) };
  });

  // Evaluate sentiment, feedback origin, FAQ cache hits, and job match scores
  let happyCount = 0;
  let neutralCount = 0;
  let notHappyCount = 0;
  let humanProvidedCount = 0;
  let aiEvaluatedCount = 0;
  let cacheHitsCount = 0;
  let nonCachedTextTurns = 0;
  let nonCachedTextCostSum = 0;
  let resumeMatchedTurns = 0;
  let jobScoreSum = 0;
  let jobScoreCount = 0;

  for (const m of assistantMessages) {
    const meta = (m.metadata ?? {}) as {
      cacheHit?: boolean;
      queryCostUsd?: number;
      jobs?: Array<{ matchScore?: number | null }>;
    };

    const jobs = meta.jobs ?? [];
    if ((m.message_type === "job_recommendations" || jobs.length > 0) && jobs.length > 0) {
      resumeMatchedTurns++;
      for (const job of jobs) {
        if (typeof job.matchScore === "number") {
          jobScoreSum += job.matchScore;
          jobScoreCount++;
        }
      }
    }

    if (meta.cacheHit) {
      cacheHitsCount++;
    } else if (m.message_type === "text" && Number(meta.queryCostUsd ?? 0) > 0) {
      nonCachedTextTurns++;
      nonCachedTextCostSum += Number(meta.queryCostUsd ?? 0);
    }

    const effectiveSentiment = (m.human_feedback ?? m.ai_sentiment) as string | null;
    if (!effectiveSentiment) continue;

    if (m.human_feedback) humanProvidedCount++;
    else if (m.ai_sentiment) aiEvaluatedCount++;

    const bucket = categorySentimentMap.get(toSafeCategory(m.question_category));
    if (effectiveSentiment === "happy") {
      happyCount++;
      if (bucket) bucket.happy++;
    } else if (effectiveSentiment === "neutral") {
      neutralCount++;
      if (bucket) bucket.neutral++;
    } else if (effectiveSentiment === "not_happy") {
      notHappyCount++;
      if (bucket) bucket.not_happy++;
    }
  }

  const categorySentiment = ALL_CATEGORIES.map((category) => {
    const bucket = categorySentimentMap.get(category) ?? { happy: 0, neutral: 0, not_happy: 0 };
    const total = bucket.happy + bucket.neutral + bucket.not_happy;
    return { category, ...bucket, total, happyRatePct: pct(bucket.happy, total) };
  });

  const avgLiveTextCostUsd =
    nonCachedTextTurns > 0 ? nonCachedTextCostSum / nonCachedTextTurns : 0.0012;
  const estimatedCacheSavingsUsd = Number((cacheHitsCount * avgLiveTextCostUsd).toFixed(6));
  const totalRatedResponses = happyCount + neutralCount + notHappyCount;

  // Aggregate daily usage, per-stage latency, and most-asked substantive questions
  const dailyMap = new Map<string, { date: string; tokens: number; costUsd: number }>();
  const stageMap = new Map<
    string,
    { stage: string; tokens: number; costUsd: number; calls: number; latencySumMs: number }
  >();

  for (const log of logs) {
    const dayKey = toIstDayKey(String(log.created_at));
    const inTok = Number(log.input_tokens ?? 0);
    const outTok = Number(log.output_tokens ?? 0);
    const cost = Number(log.cost_usd ?? 0);
    const latency = Number(log.latency_ms ?? 0);

    const dayEntry = dailyMap.get(dayKey) ?? { date: dayKey, tokens: 0, costUsd: 0 };
    dayEntry.tokens += inTok + outTok;
    dayEntry.costUsd = Number((dayEntry.costUsd + cost).toFixed(6));
    dailyMap.set(dayKey, dayEntry);

    const rawStage = String(log.stage || "other");
    const stageKey = rawStage === "job_reranking" ? "job_explanations" : rawStage;
    const stageEntry = stageMap.get(stageKey) ?? {
      stage: stageKey,
      tokens: 0,
      costUsd: 0,
      calls: 0,
      latencySumMs: 0,
    };
    stageEntry.tokens += inTok + outTok;
    stageEntry.costUsd = Number((stageEntry.costUsd + cost).toFixed(6));
    stageEntry.calls += 1;
    stageEntry.latencySumMs += latency;
    stageMap.set(stageKey, stageEntry);
  }

  // Group substantive user queries by semantic Topic (immune to typos, Hinglish, and phrasing)
  const topicMap = new Map<
    string,
    { topic: string; category: QuestionCategory; count: number; lastAskedAt: string }
  >();
  let totalTopicQueries = 0;

  for (const m of userMessages) {
    if (m.intent === "greeting" || m.intent === "acknowledgement") continue;

    const category = toSafeCategory(m.question_category);
    const topic = resolveTopicLabel(m.intent, category);
    const createdAt = String(m.created_at ?? "");
    const key = topic;
    totalTopicQueries += 1;

    const existing = topicMap.get(key);
    if (existing) {
      existing.count += 1;
      if (createdAt > existing.lastAskedAt) existing.lastAskedAt = createdAt;
    } else {
      topicMap.set(key, {
        topic,
        category,
        count: 1,
        lastAskedAt: createdAt,
      });
    }
  }

  const mostAskedTopics = Array.from(topicMap.values())
    .map((t) => ({
      topic: t.topic,
      category: t.category,
      count: t.count,
      sharePct: pct(t.count, totalTopicQueries),
      lastAskedAt: t.lastAskedAt,
    }))
    .sort((a, b) => b.count - a.count || b.lastAskedAt.localeCompare(a.lastAskedAt));

  return {
    kpis: {
      totalConversations,
      totalQueries,
      substantiveQueries,
      smallTalkQueries,
      outOfDomainQueries,
      totalTokens,
      estimatedCostUsd,
      totalRatedResponses,
      satisfactionRatePct: pct(happyCount, totalRatedResponses),
      cacheHitsCount,
      cacheHitRatePct: pct(cacheHitsCount, assistantMessages.length),
      estimatedCacheSavingsUsd,
    },
    resumeMetrics: {
      resumeUploads,
      resumeMatchedTurns,
      avgMatchScore: jobScoreCount > 0 ? Math.round(jobScoreSum / jobScoreCount) : null,
    },
    questionTypes,
    categorySentiment,
    sentimentDistribution: [
      { label: "Happy", key: "happy", count: happyCount, percentage: pct(happyCount, totalRatedResponses) },
      { label: "Neutral", key: "neutral", count: neutralCount, percentage: pct(neutralCount, totalRatedResponses) },
      { label: "Not happy", key: "not_happy", count: notHappyCount, percentage: pct(notHappyCount, totalRatedResponses) },
    ],
    feedbackSources: [
      { label: "Human Provided", key: "human_provided", count: humanProvidedCount, percentage: pct(humanProvidedCount, totalRatedResponses) },
      { label: "AI Evaluated", key: "ai_evaluated", count: aiEvaluatedCount, percentage: pct(aiEvaluatedCount, totalRatedResponses) },
    ],
    usageTrend: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    stageBreakdown: Array.from(stageMap.values())
      .map((st) => ({
        stage: st.stage,
        tokens: st.tokens,
        costUsd: st.costUsd,
        calls: st.calls,
        avgLatencyMs: st.calls > 0 ? Math.round(st.latencySumMs / st.calls) : 0,
      }))
      .sort((a, b) => b.costUsd - a.costUsd),
    mostAskedTopics,
  };
}
