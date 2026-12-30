"use client";

/**
 * What this file does:
 * Client view for the Scope 3 Analytics Dashboard (/analytics):
 *   - 4 KPI cards (Conversations, Queries, Tokens, Estimated Cost)
 *   - Question Types bar chart
 *   - Sentiment Distribution donut chart (Happy / Neutral / Not happy)
 *   - Feedback Source split clearly separating Human Provided vs AI Evaluated
 *   - Daily Token Usage & Cost trend line chart + Stage-wise cost breakdown
 *   - Recent Conversations table
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Coins,
  Cpu,
  Lock,
  MessageSquare,
  MessagesSquare,
  RefreshCw,
} from "lucide-react";
import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

interface AnalyticsPayload {
  kpis: {
    totalConversations: number;
    totalQueries: number;
    totalTokens: number;
    estimatedCostUsd: number;
    totalRatedResponses: number;
  };
  questionTypes: Array<{ category: string; count: number; percentage: number }>;
  sentimentDistribution: Array<{ label: string; key: string; count: number; percentage: number }>;
  feedbackSources: Array<{ label: string; key: string; count: number; percentage: number }>;
  usageTrend: Array<{ date: string; tokens: number; costUsd: number }>;
  stageBreakdown: Array<{ stage: string; tokens: number; costUsd: number; calls: number }>;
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

const SENTIMENT_COLORS: Record<string, string> = {
  happy: "#22c55e",
  neutral: "#f59e0b",
  not_happy: "#ef4444",
};

const MOOD_DISPLAY: Record<string, string> = {
  happy: "😊 Happy",
  neutral: "😐 Neutral",
  not_happy: "😞 Not happy",
};

export function AnalyticsDashboardView() {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);

  const fetchAnalytics = useCallback(async (selectedDays: number) => {
    setLoading(true);
    setError(null);
    setAccessDenied(false);
    try {
      const res = await fetch(`/api/analytics?days=${selectedDays}`);
      const json = await res.json();
      if (res.status === 401 || res.status === 403) {
        setAccessDenied(true);
        setData(null);
        return;
      }
      if (!res.ok) throw new Error(json.error || "Could not load analytics.");
      setData(json as AnalyticsPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAnalytics(days);
  }, [days, fetchAnalytics]);

  return (
    <div className="min-h-screen bg-[#f5f6fa] text-slate-900">
      {/* Top Banner */}
      <header className="bg-gradient-to-r from-[#2e1a6f] to-[#4b2db8] px-6 py-4 text-white shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/25"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Chat
            </Link>
            <div>
              <h1 className="text-base font-semibold sm:text-lg">
                Alumnx AI Labs | Agent Analytics Dashboard
              </h1>
              <p className="text-xs text-indigo-100">
                User interactions, feedback sources, AI sentiment, token usage, and estimated cost
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-800 outline-none"
            >
              <option value={7}>Last 7 Days</option>
              <option value={30}>Last 30 Days</option>
              <option value={365}>All Time</option>
            </select>
            <button
              type="button"
              onClick={() => fetchAnalytics(days)}
              className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-medium hover:bg-white/25"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 p-6">
        {accessDenied ? (
          <div className="mx-auto max-w-md rounded-2xl bg-white p-8 text-center shadow-xs ring-1 ring-slate-200">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
              <Lock className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-slate-900">
              Alumnx Admin Access Required
            </h2>
            <p className="mt-2 text-xs text-slate-600">
              The Agent Analytics Dashboard contains cross-user conversation logs and cost metrics,
              and is restricted to Alumnx team Admin accounts.
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <Link
                href="/"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Go to Sign In / Chat
              </Link>
            </div>
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        ) : null}

        {loading && !data ? (
          <div className="rounded-xl bg-white p-10 text-center text-sm text-slate-500 shadow-xs">
            Loading live analytics...
          </div>
        ) : data ? (
          <>
            {/* 4 Top KPI Cards */}
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl bg-white p-4 shadow-xs ring-1 ring-slate-200/70">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Total Conversations</span>
                  <MessagesSquare className="h-4 w-4 text-indigo-600" />
                </div>
                <p className="mt-2 text-2xl font-bold">{data.kpis.totalConversations.toLocaleString()}</p>
              </div>

              <div className="rounded-xl bg-white p-4 shadow-xs ring-1 ring-slate-200/70">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Total Queries</span>
                  <MessageSquare className="h-4 w-4 text-indigo-600" />
                </div>
                <p className="mt-2 text-2xl font-bold">{data.kpis.totalQueries.toLocaleString()}</p>
              </div>

              <div className="rounded-xl bg-white p-4 shadow-xs ring-1 ring-slate-200/70">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Total Tokens</span>
                  <Cpu className="h-4 w-4 text-indigo-600" />
                </div>
                <p className="mt-2 text-2xl font-bold">{data.kpis.totalTokens.toLocaleString()}</p>
              </div>

              <div className="rounded-xl bg-white p-4 shadow-xs ring-1 ring-slate-200/70">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Estimated Cost</span>
                  <Coins className="h-4 w-4 text-indigo-600" />
                </div>
                <p className="mt-2 text-2xl font-bold">${data.kpis.estimatedCostUsd.toFixed(4)}</p>
              </div>
            </section>

            {/* Middle Row: Question Types | Sentiment Distribution | Feedback Source */}
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* Question Types */}
              <div className="rounded-xl bg-white p-5 shadow-xs ring-1 ring-slate-200/70">
                <h2 className="text-sm font-semibold text-slate-900">Question Types</h2>
                <div className="mt-4 space-y-3">
                  {data.questionTypes.map((item) => (
                    <div key={item.category}>
                      <div className="flex justify-between text-xs text-slate-700">
                        <span>{item.category}</span>
                        <span className="font-semibold">
                          {item.percentage}% ({item.count})
                        </span>
                      </div>
                      <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-indigo-500"
                          style={{ width: `${item.percentage}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sentiment Distribution Donut */}
              <div className="rounded-xl bg-white p-5 shadow-xs ring-1 ring-slate-200/70">
                <h2 className="text-sm font-semibold text-slate-900">Sentiment Distribution</h2>
                {data.kpis.totalRatedResponses === 0 ? (
                  <p className="mt-12 text-center text-xs text-slate-400">
                    No rated responses yet. Send messages or click feedback buttons in chat.
                  </p>
                ) : (
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-44 w-44 shrink-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={data.sentimentDistribution}
                            dataKey="count"
                            nameKey="label"
                            innerRadius={42}
                            outerRadius={68}
                            paddingAngle={3}
                          >
                            {data.sentimentDistribution.map((entry) => (
                              <Cell
                                key={entry.key}
                                fill={SENTIMENT_COLORS[entry.key] ?? "#94a3b8"}
                              />
                            ))}
                          </Pie>
                          <Tooltip />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex-1 space-y-2 text-xs">
                      {data.sentimentDistribution.map((s) => (
                        <div key={s.key} className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: SENTIMENT_COLORS[s.key] }}
                            />
                            {s.label}
                          </span>
                          <span className="font-semibold">
                            {s.percentage}% ({s.count})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Feedback Source (Human Provided vs AI Evaluated) */}
              <div className="rounded-xl bg-white p-5 shadow-xs ring-1 ring-slate-200/70">
                <h2 className="text-sm font-semibold text-slate-900">Feedback Source</h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Explicit user clicks vs. AI-evaluated conversation sentiment
                </p>
                <div className="mt-5 space-y-4">
                  {data.feedbackSources.map((src) => (
                    <div key={src.key}>
                      <div className="flex justify-between text-xs text-slate-700">
                        <span className="font-medium">{src.label}</span>
                        <span className="font-semibold">
                          {src.percentage}% ({src.count})
                        </span>
                      </div>
                      <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full ${
                            src.key === "human_provided" ? "bg-indigo-600" : "bg-sky-400"
                          }`}
                          style={{ width: `${src.percentage}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Bottom Row: Token/Cost Trend + Stage Breakdown */}
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="rounded-xl bg-white p-5 shadow-xs ring-1 ring-slate-200/70 lg:col-span-2">
                <h2 className="text-sm font-semibold text-slate-900">Token Usage & Cost Trend</h2>
                {data.usageTrend.length === 0 ? (
                  <p className="mt-12 text-center text-xs text-slate-400">No usage logs yet.</p>
                ) : (
                  <div className="mt-3 h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.usageTrend}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis yAxisId="left" tick={{ fontSize: 11 }} />
                        <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        <Line
                          yAxisId="left"
                          type="monotone"
                          dataKey="tokens"
                          name="Tokens"
                          stroke="#6366f1"
                          strokeWidth={2}
                        />
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="costUsd"
                          name="Cost (USD)"
                          stroke="#10b981"
                          strokeWidth={2}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-white p-5 shadow-xs ring-1 ring-slate-200/70">
                <h2 className="text-sm font-semibold text-slate-900">Stage-Wise Cost Breakdown</h2>
                <div className="mt-3 space-y-2.5 text-xs">
                  {data.stageBreakdown.length === 0 ? (
                    <p className="text-slate-400">No stage data recorded yet.</p>
                  ) : (
                    data.stageBreakdown.map((st) => (
                      <div
                        key={st.stage}
                        className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2"
                      >
                        <div>
                          <p className="font-mono text-[11px] font-medium text-slate-800">
                            {st.stage}
                          </p>
                          <p className="text-[10px] text-slate-500">
                            {st.calls} calls &middot; {st.tokens.toLocaleString()} tok
                          </p>
                        </div>
                        <span className="font-semibold text-slate-900">
                          ${st.costUsd.toFixed(5)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>

            {/* Recent Conversations Table */}
            <section className="rounded-xl bg-white p-5 shadow-xs ring-1 ring-slate-200/70">
              <h2 className="text-sm font-semibold text-slate-900">Recent Conversations</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">User Question (Sample)</th>
                      <th className="py-2 pr-3">Feedback</th>
                      <th className="py-2 pr-3">Sentiment Source</th>
                      <th className="py-2 pr-3">Tokens (In / Out)</th>
                      <th className="py-2">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentConversations.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-400">
                          No conversations recorded yet.
                        </td>
                      </tr>
                    ) : (
                      data.recentConversations.map((c, idx) => (
                        <tr key={c.id} className="border-b border-slate-100 last:border-none">
                          <td className="py-2.5 pr-3 text-slate-500">{idx + 1}</td>
                          <td className="max-w-xs truncate py-2.5 pr-3 font-medium text-slate-800">
                            {c.sampleQuestion}
                          </td>
                          <td className="py-2.5 pr-3">
                            {c.feedback ? MOOD_DISPLAY[c.feedback] ?? c.feedback : "—"}
                          </td>
                          <td className="py-2.5 pr-3">
                            {c.sentimentSource === "human_provided" ? (
                              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                                Human Provided
                              </span>
                            ) : c.sentimentSource === "ai_evaluated" ? (
                              <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
                                AI Evaluated
                              </span>
                            ) : (
                              <span className="text-slate-400">Pending</span>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                            {c.tokensIn.toLocaleString()} / {c.tokensOut.toLocaleString()}
                          </td>
                          <td className="py-2.5 font-mono text-[11px] font-semibold text-slate-900">
                            ${c.costUsd.toFixed(5)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
