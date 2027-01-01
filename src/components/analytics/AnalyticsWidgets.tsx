"use client";

/**
 * What this file does:
 * Reusable white, black, and orange summary widgets for the Admin Analytics Dashboard:
 *   - Top KPI cards (Conversations, Queries, Tokens, Cost, Cache Efficiency, Happiness)
 *   - Category x Sentiment breakdown & Resume/MCP Job Matcher funnel
 *   - Window-scoped Recent Conversations audit table
 */

import {
  Briefcase,
  Coins,
  Cpu,
  MessageSquare,
  MessagesSquare,
  Smile,
  Zap,
} from "lucide-react";

export interface AnalyticsPayload {
  period: {
    range: "month" | "7d" | "all";
    month: string;
    currentMonth: string;
    availableMonths: string[];
  };
  kpis: {
    totalConversations: number;
    totalQueries: number;
    substantiveQueries: number;
    smallTalkQueries: number;
    outOfDomainQueries: number;
    totalTokens: number;
    estimatedCostUsd: number;
    totalRatedResponses: number;
    satisfactionRatePct: number;
    cacheHitsCount: number;
    cacheHitRatePct: number;
    estimatedCacheSavingsUsd: number;
  };
  resumeMetrics: {
    resumeUploads: number;
    resumeMatchedTurns: number;
    avgMatchScore: number | null;
  };
  questionTypes: Array<{ category: string; count: number; percentage: number }>;
  categorySentiment: Array<{
    category: string;
    happy: number;
    neutral: number;
    not_happy: number;
    total: number;
    happyRatePct: number;
  }>;
  sentimentDistribution: Array<{ label: string; key: string; count: number; percentage: number }>;
  feedbackSources: Array<{ label: string; key: string; count: number; percentage: number }>;
  usageTrend: Array<{ date: string; tokens: number; costUsd: number }>;
  stageBreakdown: Array<{
    stage: string;
    tokens: number;
    costUsd: number;
    calls: number;
    avgLatencyMs: number;
  }>;
  recentConversations: Array<{
    id: string;
    sampleQuestion: string;
    feedback: string | null;
    sentimentSource: string | null;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    updatedAt: string;
  }>;
}

const MOOD_DISPLAY: Record<string, string> = {
  happy: "Happy",
  neutral: "Neutral",
  not_happy: "Not happy",
};

export function KpiCardsGrid({ kpis }: { kpis: AnalyticsPayload["kpis"] }) {
  const avgTokensPerQuery =
    kpis.totalQueries > 0 ? Math.round(kpis.totalTokens / kpis.totalQueries) : 0;

  const cards = [
    {
      label: "Conversations",
      value: kpis.totalConversations.toLocaleString(),
      sub: `${kpis.totalRatedResponses} rated replies`,
      Icon: MessagesSquare,
    },
    {
      label: "Total Queries",
      value: kpis.totalQueries.toLocaleString(),
      sub: `${kpis.substantiveQueries} substantive · ${kpis.smallTalkQueries} greetings`,
      Icon: MessageSquare,
    },
    {
      label: "Total Tokens",
      value: kpis.totalTokens.toLocaleString(),
      sub: `${avgTokensPerQuery.toLocaleString()} avg / query`,
      Icon: Cpu,
    },
    {
      label: "Estimated Cost",
      value: `$${kpis.estimatedCostUsd.toFixed(4)}`,
      sub: `${kpis.outOfDomainQueries} off-topic queries`,
      Icon: Coins,
    },
    {
      label: "FAQ Cache Hit Rate",
      value: `${kpis.cacheHitRatePct}%`,
      sub: `${kpis.cacheHitsCount} hits · ~$${kpis.estimatedCacheSavingsUsd.toFixed(4)} saved`,
      Icon: Zap,
    },
    {
      label: "Happiness Rate",
      value: `${kpis.satisfactionRatePct}%`,
      sub: `Across ${kpis.totalRatedResponses} rated responses`,
      Icon: Smile,
    },
  ];

  return (
    <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      {cards.map(({ label, value, sub, Icon }) => (
        <div
          key={label}
          className="rounded-xl border border-orange-200/75 bg-white p-4 shadow-2xs transition hover:border-orange-300"
        >
          <div className="flex items-center justify-between text-xs font-medium text-zinc-600">
            <span>{label}</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-50 text-orange-600">
              <Icon className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-zinc-950">{value}</p>
          <p className="mt-1 truncate text-[11px] text-zinc-500">{sub}</p>
        </div>
      ))}
    </section>
  );
}

export function CategorySentimentAndResumeGrid({
  categorySentiment,
  resumeMetrics,
}: {
  categorySentiment: AnalyticsPayload["categorySentiment"];
  resumeMetrics: AnalyticsPayload["resumeMetrics"];
}) {
  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="rounded-xl border border-orange-200/75 bg-white p-5 shadow-2xs lg:col-span-2">
        <h2 className="text-sm font-semibold text-zinc-950">
          Category &times; Sentiment Breakdown
        </h2>
        <p className="mt-0.5 text-[11px] text-zinc-500">
          Identifies which topic areas drive Happy vs. Not happy feedback
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-orange-100 text-zinc-500">
                <th className="py-2 pr-3 font-medium">Category</th>
                <th className="py-2 pr-3 font-medium">Happy</th>
                <th className="py-2 pr-3 font-medium">Neutral</th>
                <th className="py-2 pr-3 font-medium">Not happy</th>
                <th className="py-2 font-medium">Happy Rate</th>
              </tr>
            </thead>
            <tbody>
              {categorySentiment.map((row) => (
                <tr key={row.category} className="border-b border-zinc-100 last:border-none">
                  <td className="py-2 pr-3 font-medium text-zinc-950">{row.category}</td>
                  <td className="py-2 pr-3 font-mono text-orange-600">{row.happy}</td>
                  <td className="py-2 pr-3 font-mono text-zinc-600">{row.neutral}</td>
                  <td className="py-2 pr-3 font-mono text-zinc-950">{row.not_happy}</td>
                  <td className="py-2">
                    <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-700">
                      {row.total > 0 ? `${row.happyRatePct}%` : "—"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-orange-200/75 bg-gradient-to-br from-white to-orange-50/40 p-5 shadow-2xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-950">Resume &amp; Job Matcher</h2>
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-100 text-orange-600">
            <Briefcase className="h-4 w-4" />
          </span>
        </div>
        <p className="mt-0.5 text-[11px] text-zinc-500">
          In-memory PDF/DOCX extraction and live MCP job ranking
        </p>
        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between rounded-lg border border-orange-100 bg-white px-3.5 py-2.5 text-xs">
            <span className="text-zinc-600">Resumes Processed</span>
            <span className="font-mono font-bold text-zinc-950">
              {resumeMetrics.resumeUploads}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-orange-100 bg-white px-3.5 py-2.5 text-xs">
            <span className="text-zinc-600">Matched Turns (&ge;1 Job)</span>
            <span className="font-mono font-bold text-zinc-950">
              {resumeMetrics.resumeMatchedTurns}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-orange-100 bg-white px-3.5 py-2.5 text-xs">
            <span className="text-zinc-600">Avg Top-5 Match Score</span>
            <span className="rounded-full bg-orange-600 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white">
              {resumeMetrics.avgMatchScore !== null ? `${resumeMetrics.avgMatchScore}%` : "—"}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

export function RecentConversationsTable({
  conversations,
}: {
  conversations: AnalyticsPayload["recentConversations"];
}) {
  return (
    <section className="rounded-xl border border-orange-200/75 bg-white p-5 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-zinc-950">Recent Conversations</h2>
        <span className="text-[11px] text-zinc-500">
          Tokens &amp; cost reflect activity inside selected window
        </span>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-orange-100 text-zinc-500">
              <th className="py-2 pr-3 font-medium">#</th>
              <th className="py-2 pr-3 font-medium">User Question (Sample)</th>
              <th className="py-2 pr-3 font-medium">Feedback</th>
              <th className="py-2 pr-3 font-medium">Sentiment Source</th>
              <th className="py-2 pr-3 font-medium">Tokens (In / Out)</th>
              <th className="py-2 font-medium">Cost</th>
            </tr>
          </thead>
          <tbody>
            {conversations.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center text-zinc-400">
                  No conversations recorded yet.
                </td>
              </tr>
            ) : (
              conversations.map((c, idx) => (
                <tr key={c.id} className="border-b border-zinc-100 last:border-none">
                  <td className="py-2.5 pr-3 text-zinc-500">{idx + 1}</td>
                  <td className="max-w-xs truncate py-2.5 pr-3 font-medium text-zinc-950">
                    {c.sampleQuestion}
                  </td>
                  <td className="py-2.5 pr-3 text-zinc-800">
                    {c.feedback ? MOOD_DISPLAY[c.feedback] ?? c.feedback : "—"}
                  </td>
                  <td className="py-2.5 pr-3">
                    {c.sentimentSource === "human_provided" ? (
                      <span className="rounded-full bg-orange-600 px-2 py-0.5 text-[10px] font-medium text-white">
                        Human Provided
                      </span>
                    ) : c.sentimentSource === "ai_evaluated" ? (
                      <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-white">
                        AI Evaluated
                      </span>
                    ) : (
                      <span className="text-zinc-400">Pending</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-zinc-700">
                    {c.tokensIn.toLocaleString()} / {c.tokensOut.toLocaleString()}
                  </td>
                  <td className="py-2.5 font-mono text-[11px] font-semibold text-zinc-950">
                    ${c.costUsd.toFixed(5)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
