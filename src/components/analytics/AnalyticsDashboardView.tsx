"use client";

/**
 * White, black, and orange Admin Analytics Dashboard (/analytics):
 * defaults to the active calendar month (auto-starting from 0 each 1st),
 * supports browsing any past month via a custom White/Black/Orange picker,
 * and shows live no-store Refresh feedback.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Calendar, Check, ChevronDown, Lock, RefreshCw } from "lucide-react";
import {
  FeedbackSourceCard,
  QuestionTypesCard,
  SentimentChartCard,
  UsageAndStageSection,
} from "@/components/analytics/AnalyticsCharts";
import {
  CategorySentimentAndResumeGrid,
  KpiCardsGrid,
  RecentConversationsTable,
  type AnalyticsPayload,
} from "@/components/analytics/AnalyticsWidgets";

/** Formats a YYYY-MM key cleanly (e.g. "2027-01" -> "Jan 2027"). */
function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });
}

export function AnalyticsDashboardView() {
  const [range, setRange] = useState<"month" | "7d" | "all">("month");
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [monthMenuOpen, setMonthMenuOpen] = useState(false);

  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const closeOnOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMonthMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, []);

  /** Fetches fresh analytics rows for the active period, cancelling stale requests. */
  const fetchAnalytics = useCallback(
    async (nextRange: "month" | "7d" | "all", monthKey: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setError(null);
      setAccessDenied(false);
      try {
        const params = new URLSearchParams({ range: nextRange });
        if (nextRange === "month" && monthKey) {
          params.set("month", monthKey);
        }

        const res = await fetch(`/api/analytics?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const json = await res.json();
        if (res.status === 401 || res.status === 403) {
          setAccessDenied(true);
          setData(null);
          return;
        }
        if (!res.ok) throw new Error(json.error || "Could not load analytics.");

        const payload = json as AnalyticsPayload;
        setData(payload);
        setLastUpdated(
          new Date().toLocaleTimeString("en-US", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load analytics.");
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    fetchAnalytics(range, selectedMonth);
    return () => abortRef.current?.abort();
  }, [range, selectedMonth, fetchAnalytics]);

  const currentMonth = data?.period?.currentMonth ?? "";
  const activeMonth = selectedMonth || data?.period?.month || "";
  const availableMonths = data?.period?.availableMonths ?? (activeMonth ? [activeMonth] : []);
  const isViewingCurrentMonth = range === "month" && activeMonth === currentMonth;

  return (
    <div className="min-h-screen bg-gradient-to-b from-white via-orange-50/20 to-white text-zinc-950">
      <header className="border-b border-orange-200/70 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/?view=chat"
              className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50/70 px-3 py-1.5 text-xs font-medium text-zinc-950 transition hover:border-orange-400 hover:bg-orange-100"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-orange-600" />
              Open Chat
            </Link>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-zinc-950">
                Alumnx AI Labs &middot; Analytics
              </h1>
              <p className="text-xs text-zinc-600">
                Monthly reset metrics, sentiment, cache savings, latency, and cost
                {lastUpdated ? ` · Updated ${lastUpdated}` : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Range Pills */}
            <div
              role="group"
              aria-label="Analytics range"
              className="inline-flex rounded-lg border border-orange-200 bg-orange-50/55 p-0.5 text-xs"
            >
              <button
                type="button"
                onClick={() => {
                  setRange("month");
                  setSelectedMonth(currentMonth);
                }}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  isViewingCurrentMonth
                    ? "bg-zinc-950 text-white shadow-2xs"
                    : "text-zinc-700 hover:text-orange-700"
                }`}
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => setRange("7d")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  range === "7d"
                    ? "bg-zinc-950 text-white shadow-2xs"
                    : "text-zinc-700 hover:text-orange-700"
                }`}
              >
                7 Days
              </button>
              <button
                type="button"
                onClick={() => setRange("all")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  range === "all"
                    ? "bg-zinc-950 text-white shadow-2xs"
                    : "text-zinc-700 hover:text-orange-700"
                }`}
              >
                All Time
              </button>
            </div>

            {/* Custom Styled Month Selector (No Native OS Dropdown) */}
            {availableMonths.length > 0 && (
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMonthMenuOpen((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    range === "month" && !isViewingCurrentMonth
                      ? "border-orange-500 bg-orange-50 text-orange-800"
                      : "border-orange-200 bg-white text-zinc-900 hover:border-orange-400"
                  }`}
                >
                  <Calendar className="h-3.5 w-3.5 text-orange-600" />
                  <span>{formatMonthLabel(activeMonth)}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
                </button>

                {monthMenuOpen && (
                  <div className="absolute right-0 z-20 mt-1.5 w-44 rounded-xl border border-orange-200 bg-white p-1 shadow-md">
                    <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                      Select Month
                    </p>
                    {availableMonths.map((mKey) => {
                      const isPicked = range === "month" && mKey === activeMonth;
                      return (
                        <button
                          key={mKey}
                          type="button"
                          onClick={() => {
                            setRange("month");
                            setSelectedMonth(mKey);
                            setMonthMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                            isPicked
                              ? "bg-orange-50 font-semibold text-orange-700"
                              : "text-zinc-800 hover:bg-zinc-50"
                          }`}
                        >
                          <span>
                            {formatMonthLabel(mKey)}
                            {mKey === currentMonth ? " (Current)" : ""}
                          </span>
                          {isPicked && <Check className="h-3.5 w-3.5 text-orange-600" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => fetchAnalytics(range, selectedMonth)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-600 to-orange-500 px-3 py-1.5 text-xs font-medium text-white shadow-xs transition hover:from-orange-700 hover:to-orange-600 disabled:opacity-70"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 p-6">
        {accessDenied ? (
          <div className="mx-auto max-w-md rounded-2xl border border-orange-200 bg-white p-8 text-center shadow-xs">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-orange-50 text-orange-600">
              <Lock className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-zinc-950">Admin Access Required</h2>
            <p className="mt-2 text-xs leading-relaxed text-zinc-600">
              The Analytics Dashboard aggregates cross-user conversations and cost metrics,
              and is restricted to authorized Alumnx Admin accounts.
            </p>
            <div className="mt-5 flex justify-center">
              <Link
                href="/"
                className="rounded-lg bg-gradient-to-r from-orange-600 to-orange-500 px-4 py-2 text-xs font-medium text-white shadow-xs transition hover:from-orange-700 hover:to-orange-600"
              >
                Return to Sign In / Chat
              </Link>
            </div>
          </div>
        ) : error ? (
          <div className="rounded-xl border border-orange-300 bg-orange-50 p-4 text-sm text-zinc-950">
            {error}
          </div>
        ) : null}

        {loading && !data ? (
          <div className="rounded-xl border border-orange-200/75 bg-white p-10 text-center text-sm text-zinc-500">
            Loading live analytics...
          </div>
        ) : data ? (
          <div className={`space-y-6 transition-opacity ${loading ? "opacity-75" : "opacity-100"}`}>
            <KpiCardsGrid kpis={data.kpis} />

            <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <QuestionTypesCard questionTypes={data.questionTypes} />
              <SentimentChartCard
                totalRatedResponses={data.kpis.totalRatedResponses}
                sentimentDistribution={data.sentimentDistribution}
              />
              <FeedbackSourceCard feedbackSources={data.feedbackSources} />
            </section>

            <CategorySentimentAndResumeGrid
              categorySentiment={data.categorySentiment}
              resumeMetrics={data.resumeMetrics}
            />

            <UsageAndStageSection
              usageTrend={data.usageTrend}
              stageBreakdown={data.stageBreakdown}
            />

            <RecentConversationsTable conversations={data.recentConversations} />
          </div>
        ) : null}
      </main>
    </div>
  );
}
