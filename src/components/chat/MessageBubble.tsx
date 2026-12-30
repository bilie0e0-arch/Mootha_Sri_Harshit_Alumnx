"use client";

/**
 * What this file does:
 * Renders a single WhatsApp-style message bubble for:
 *   - User text messages (green bubble + timestamp + double checkmarks)
 *   - User PDF/Word resume uploads (file attachment card)
 *   - Assistant grounded replies (Markdown text)
 *   - Assistant job recommendation cards (with exact portal View Job links)
 *   - Inline Happy / Neutral / Not happy feedback buttons + Query Token/Cost breakdown
 */

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  CheckCheck,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Frown,
  Meh,
  Smile,
  Briefcase,
} from "lucide-react";
import type { ChatMessageRecord, SentimentValue } from "@/types";

interface MessageBubbleProps {
  message: ChatMessageRecord;
  onFeedback: (messageId: string, feedback: SentimentValue) => void;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function formatFileSize(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MessageBubble({ message, onFeedback }: MessageBubbleProps) {
  const [showCostDetails, setShowCostDetails] = useState(false);
  const isUser = message.role === "user";

  const activeFeedback = message.human_feedback;
  const inferredMood = !activeFeedback ? message.ai_sentiment : null;
  const jobs = message.metadata?.jobs ?? [];
  const stages = message.metadata?.usageStages ?? [];
  const cacheHit = Boolean(message.metadata?.cacheHit);
  const queryTokens =
    (message.metadata?.queryTokensIn ?? 0) + (message.metadata?.queryTokensOut ?? 0);
  const queryCost = message.metadata?.queryCostUsd ?? 0;

  return (
    <div className={`flex w-full ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`relative max-w-[85%] rounded-lg px-3.5 py-2.5 shadow-sm sm:max-w-[72%] ${
          isUser
            ? "rounded-tr-none bg-[#d9fdd3] text-[#111b21]"
            : "rounded-tl-none bg-white text-[#111b21]"
        }`}
      >
        {/* User uploaded resume attachment bubble */}
        {isUser && message.message_type === "resume_upload" ? (
          <div className="flex items-center gap-3 rounded-md bg-black/5 px-3 py-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-rose-600 text-xs font-bold text-white">
              {message.metadata?.fileName?.toLowerCase().endsWith(".docx") ? "DOCX" : "PDF"}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{message.metadata?.fileName}</p>
              <p className="text-xs text-gray-600">
                {formatFileSize(message.metadata?.fileSizeBytes)}
              </p>
            </div>
          </div>
        ) : (
          <div className="prose prose-sm max-w-none break-words text-[14px] leading-relaxed text-[#111b21] prose-p:my-1 prose-ul:my-1 prose-li:my-0.5">
            <ReactMarkdown>{message.content}</ReactMarkdown>
          </div>
        )}

        {/* Recommended Job Cards returned from Alumnx Jobs MCP + Custom Re-Ranker */}
        {!isUser && jobs.length > 0 && (
          <div className="mt-3 space-y-2.5">
            {jobs.map((job) => (
              <div
                key={job.id}
                className="rounded-lg border border-gray-200 bg-[#f8fafc] p-3 transition hover:border-emerald-300"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-100 text-emerald-700">
                      <Briefcase className="h-4 w-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold text-gray-900">{job.title}</h4>
                      <p className="text-xs text-gray-600">
                        {job.company} &middot; {job.location}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      {job.matchScore}% match
                    </span>
                    <a
                      href={job.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                    >
                      View Job <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                {job.reason && <p className="mt-2 text-xs text-gray-700">{job.reason}</p>}

                {job.matchedSkills.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {job.matchedSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Timestamp & WhatsApp read ticks */}
        <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-gray-500">
          <span>{formatTime(message.created_at)}</span>
          {isUser && <CheckCheck className="h-3.5 w-3.5 text-[#53bdeb]" />}
        </div>

        {/* Assistant Footer: Explicit Feedback Buttons + Query-Level Token/Cost Breakdown */}
        {!isUser && (
          <div className="mt-2 border-t border-gray-100 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* 3-point Human Feedback buttons */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-[10px] font-medium text-gray-400">Helpful?</span>
                <button
                  type="button"
                  onClick={() => onFeedback(message.id, "happy")}
                  title="Happy"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition ${
                    activeFeedback === "happy"
                      ? "bg-emerald-100 font-semibold text-emerald-800 ring-1 ring-emerald-300"
                      : "bg-gray-100 text-gray-600 hover:bg-emerald-50"
                  }`}
                >
                  <Smile className="h-3 w-3" /> Happy
                </button>
                <button
                  type="button"
                  onClick={() => onFeedback(message.id, "neutral")}
                  title="Neutral"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition ${
                    activeFeedback === "neutral"
                      ? "bg-amber-100 font-semibold text-amber-800 ring-1 ring-amber-300"
                      : "bg-gray-100 text-gray-600 hover:bg-amber-50"
                  }`}
                >
                  <Meh className="h-3 w-3" /> Neutral
                </button>
                <button
                  type="button"
                  onClick={() => onFeedback(message.id, "not_happy")}
                  title="Not happy"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition ${
                    activeFeedback === "not_happy"
                      ? "bg-rose-100 font-semibold text-rose-800 ring-1 ring-rose-300"
                      : "bg-gray-100 text-gray-600 hover:bg-rose-50"
                  }`}
                >
                  <Frown className="h-3 w-3" /> Not happy
                </button>
              </div>

              {/* Query-level token & cost toggle */}
              {cacheHit ? (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                  Cached FAQ &middot; 0 tok &middot; $0.00
                </span>
              ) : queryTokens > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowCostDetails((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-200"
                >
                  <FileText className="h-2.5 w-2.5" />
                  {queryTokens.toLocaleString()} tok &middot; ${queryCost.toFixed(5)}
                  {showCostDetails ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              ) : null}
            </div>

            {inferredMood && (
              <p className="mt-1 text-[10px] text-gray-400">
                AI-evaluated mood: {inferredMood.replace("_", " ")} (click above to rate directly)
              </p>
            )}

            {/* Stage-wise query token & cost breakdown */}
            {showCostDetails && stages.length > 0 && (
              <div className="mt-2 rounded-md bg-slate-50 p-2 text-[11px] text-slate-700">
                <p className="mb-1 font-semibold text-slate-800">Stage-wise Query Usage:</p>
                <div className="space-y-1">
                  {stages.map((s, idx) => (
                    <div key={`${s.stage}-${idx}`} className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[10px]">{s.stage}</span>
                      <span className="shrink-0 text-[10px] text-slate-600">
                        {s.inputTokens} in / {s.outputTokens} out &middot; ${s.costUsd.toFixed(6)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
