"use client";

/**
 * Chart and breakdown sections for the Admin Analytics Dashboard.
 */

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
import type { AnalyticsPayload } from "@/components/analytics/AnalyticsWidgets";

const SENTIMENT_COLORS: Record<string, string> = {
  happy: "#ea580c",
  neutral: "#a1a1aa",
  not_happy: "#18181b",
};

/** Displays the 5 question category distribution bars. */
export function QuestionTypesCard({
  questionTypes,
}: {
  questionTypes: AnalyticsPayload["questionTypes"];
}) {
  return (
    <div className="rounded-xl border border-orange-200/75 bg-white p-5 shadow-2xs">
      <h2 className="text-sm font-semibold text-zinc-950">Question Types</h2>
      <div className="mt-4 space-y-3">
        {questionTypes.map((item) => (
          <div key={item.category}>
            <div className="flex justify-between text-xs text-zinc-700">
              <span>{item.category}</span>
              <span className="font-semibold text-zinc-950">
                {item.percentage}% ({item.count})
              </span>
            </div>
            <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-orange-100/70">
              <div
                className="h-full rounded-full bg-gradient-to-r from-orange-600 to-amber-500"
                style={{ width: `${item.percentage}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Displays overall Happy / Neutral / Not happy sentiment as a donut chart. */
export function SentimentChartCard({
  totalRatedResponses,
  sentimentDistribution,
}: {
  totalRatedResponses: number;
  sentimentDistribution: AnalyticsPayload["sentimentDistribution"];
}) {
  return (
    <div className="rounded-xl border border-orange-200/75 bg-white p-5 shadow-2xs">
      <h2 className="text-sm font-semibold text-zinc-950">Sentiment Distribution</h2>
      {totalRatedResponses === 0 ? (
        <p className="mt-12 text-center text-xs text-zinc-400">
          No rated responses yet. Send messages or submit feedback in chat.
        </p>
      ) : (
        <div className="mt-2 flex items-center gap-2">
          <div className="h-44 w-44 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={sentimentDistribution}
                  dataKey="count"
                  nameKey="label"
                  innerRadius={42}
                  outerRadius={68}
                  paddingAngle={3}
                >
                  {sentimentDistribution.map((entry) => (
                    <Cell
                      key={entry.key}
                      fill={SENTIMENT_COLORS[entry.key] ?? "#a1a1aa"}
                    />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex-1 space-y-2 text-xs">
            {sentimentDistribution.map((s) => (
              <div key={s.key} className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-zinc-700">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: SENTIMENT_COLORS[s.key] }}
                  />
                  {s.label}
                </span>
                <span className="font-semibold text-zinc-950">
                  {s.percentage}% ({s.count})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Shows the strict split between explicit user clicks and AI-evaluated mood. */
export function FeedbackSourceCard({
  feedbackSources,
}: {
  feedbackSources: AnalyticsPayload["feedbackSources"];
}) {
  return (
    <div className="rounded-xl border border-orange-200/75 bg-white p-5 shadow-2xs">
      <h2 className="text-sm font-semibold text-zinc-950">Feedback Source</h2>
      <p className="mt-0.5 text-[11px] text-zinc-500">
        Explicit user clicks vs. AI-evaluated conversation sentiment (kept separate)
      </p>
      <div className="mt-5 space-y-4">
        {feedbackSources.map((src) => (
          <div key={src.key}>
            <div className="flex justify-between text-xs text-zinc-700">
              <span className="font-medium">{src.label}</span>
              <span className="font-semibold text-zinc-950">
                {src.percentage}% ({src.count})
              </span>
            </div>
            <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-zinc-100">
              <div
                className={`h-full rounded-full ${
                  src.key === "human_provided"
                    ? "bg-gradient-to-r from-orange-600 to-orange-500"
                    : "bg-zinc-900"
                }`}
                style={{ width: `${src.percentage}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Renders the daily token/cost trend chart next to per-stage latency and cost cards. */
export function UsageAndStageSection({
  usageTrend,
  stageBreakdown,
}: {
  usageTrend: AnalyticsPayload["usageTrend"];
  stageBreakdown: AnalyticsPayload["stageBreakdown"];
}) {
  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="rounded-xl border border-orange-200/75 bg-white p-5 shadow-2xs lg:col-span-2">
        <h2 className="text-sm font-semibold text-zinc-950">
          Token Usage &amp; Cost Trend
        </h2>
        {usageTrend.length === 0 ? (
          <p className="mt-12 text-center text-xs text-zinc-400">No usage logs yet.</p>
        ) : (
          <div className="mt-3 h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={usageTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#fed7aa" strokeOpacity={0.5} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#52525b" }} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "#52525b" }} />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 11, fill: "#52525b" }}
                />
                <Tooltip />
                <Legend />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="tokens"
                  name="Tokens"
                  stroke="#ea580c"
                  strokeWidth={2.2}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="costUsd"
                  name="Cost (USD)"
                  stroke="#18181b"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-orange-200/75 bg-white p-5 shadow-2xs">
        <h2 className="text-sm font-semibold text-zinc-950">
          Stage-Wise Latency &amp; Cost
        </h2>
        <div className="mt-3 space-y-2 text-xs">
          {stageBreakdown.length === 0 ? (
            <p className="text-zinc-400">No stage data recorded yet.</p>
          ) : (
            stageBreakdown.map((st) => (
              <div
                key={st.stage}
                className="flex items-center justify-between rounded-lg border border-orange-100 bg-orange-50/35 px-3 py-2"
              >
                <div className="min-w-0 pr-2">
                  <p className="truncate font-mono text-[11px] font-medium text-zinc-950">
                    {st.stage}
                  </p>
                  <p className="text-[10px] text-zinc-600">
                    {st.calls} calls &middot; {st.tokens.toLocaleString()} tok &middot;{" "}
                    {st.avgLatencyMs} ms avg
                  </p>
                </div>
                <span className="shrink-0 font-mono font-semibold text-orange-700">
                  ${st.costUsd.toFixed(5)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
