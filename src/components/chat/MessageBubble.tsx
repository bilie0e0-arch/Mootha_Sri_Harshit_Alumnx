"use client";

/**
 * What this file does:
 * Renders a single minimalist monochrome message block for:
 *   - User queries (charcoal bubble) and PDF/DOCX resume attachment cards
 *   - Assistant grounded replies (clean white card with Markdown)
 *   - Ranked Alumnx Jobs cards with match score, matched skills, and Apply links
 *   - Explicit Happy / Neutral / Not happy buttons + expandable token/cost details
 */

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  Briefcase,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Frown,
  Meh,
  Smile,
} from "lucide-react";
import type { ChatMessageRecord, SentimentValue } from "@/types";

interface MessageBubbleProps {
  message: ChatMessageRecord;
  isAdmin?: boolean;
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

export function MessageBubble({
  message,
  isAdmin = false,
  onFeedback,
}: MessageBubbleProps) {
  const [showCostDetails, setShowCostDetails] = useState(false);
  const isUser = message.role === "user";

  const activeFeedback = message.human_feedback;
  const inferredMood = isAdmin && !activeFeedback ? message.ai_sentiment : null;
  const jobs = message.metadata?.jobs ?? [];
  const stages = message.metadata?.usageStages ?? [];
  const cacheHit = Boolean(message.metadata?.cacheHit);
  const queryTokens =
    (message.metadata?.queryTokensIn ?? 0) + (message.metadata?.queryTokensOut ?? 0);
  const queryCost = message.metadata?.queryCostUsd ?? 0;

  if (isUser) {
    return (
      <div className="flex w-full justify-end">
        <div className="max-w-[85%] rounded-2xl bg-zinc-950 px-4 py-2.5 text-white shadow-xs sm:max-w-[75%]">
          {message.message_type === "resume_upload" ? (
            <div className="flex items-center gap-3 rounded-xl border border-orange-500/40 bg-zinc-900 px-3 py-2">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-orange-600 to-amber-500 text-[10px] font-bold text-white shadow-xs">
                {message.metadata?.fileName?.toLowerCase().endsWith(".docx") ? "DOCX" : "PDF"}
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-white">
                  {message.metadata?.fileName}
                </p>
                <p className="text-[11px] text-orange-200/80">
                  {formatFileSize(message.metadata?.fileSizeBytes)}
                </p>
              </div>
            </div>
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
              {message.content}
            </p>
          )}
          <p className="mt-1 text-right text-[10px] text-zinc-400">
            {formatTime(message.created_at)}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex w-full justify-start">
      <div className="w-full max-w-[92%] rounded-2xl border border-orange-200/70 bg-white px-4 py-3.5 text-zinc-950 shadow-xs sm:max-w-[85%]">
        <div className="prose prose-sm prose-zinc max-w-none break-words text-[14px] leading-relaxed text-zinc-950 prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-0.5 prose-a:text-orange-600 prose-strong:text-zinc-950">
          <ReactMarkdown>{message.content}</ReactMarkdown>
        </div>

        {/* Top-5 Ranked Job Cards from Alumnx Jobs MCP */}
        {jobs.length > 0 && (
          <div className="mt-3.5 space-y-2.5">
            {jobs.map((job) => (
              <div
                key={job.id}
                className="rounded-xl border border-orange-200/80 bg-gradient-to-br from-white to-orange-50/45 p-3.5 transition hover:border-orange-400 hover:shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-orange-200 bg-orange-50 text-orange-600">
                      <Briefcase className="h-4 w-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold text-zinc-950">{job.title}</h4>
                      <p className="text-xs text-zinc-600">
                        {job.company} &middot; {job.location}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {job.matchScore !== null && (
                      <span className="rounded-full border border-orange-200 bg-orange-100 px-2.5 py-0.5 text-[11px] font-semibold text-orange-800">
                        {job.matchScore}% match
                      </span>
                    )}
                    <a
                      href={job.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-orange-600 to-orange-500 px-2.5 py-1 text-[11px] font-medium text-white shadow-xs transition hover:from-orange-700 hover:to-orange-600"
                    >
                      View Job <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                {job.reason && <p className="mt-2 text-xs text-zinc-800">{job.reason}</p>}

                {job.matchedSkills.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {job.matchedSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-md border border-orange-200/80 bg-white px-2 py-0.5 text-[10px] font-medium text-zinc-900"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                )}

                {job.missingSkills.length > 0 && (
                  <p className="mt-1.5 text-[10px] text-zinc-600">
                    <span className="font-medium text-zinc-800">Skill gaps:</span>{" "}
                    {job.missingSkills.join(", ")}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Feedback Controls (+ Admin-only Token/Cost & AI Mood Inspection) */}
        <div className="mt-3 border-t border-orange-100 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 text-[10px] font-medium text-zinc-500">
                Feedback:
              </span>
              {(
                [
                  { key: "happy", label: "Happy", Icon: Smile },
                  { key: "neutral", label: "Neutral", Icon: Meh },
                  { key: "not_happy", label: "Not happy", Icon: Frown },
                ] as const
              ).map(({ key, label, Icon }) => {
                const selected = activeFeedback === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onFeedback(message.id, key)}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] transition ${
                      selected
                        ? "bg-orange-600 font-medium text-white shadow-xs"
                        : "bg-zinc-100 text-zinc-700 hover:bg-orange-50 hover:text-orange-700"
                    }`}
                  >
                    <Icon className="h-3 w-3" /> {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {isAdmin &&
                (cacheHit ? (
                  <span className="rounded-md border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10px] font-medium text-orange-800">
                    Cached FAQ &middot; 0 tok &middot; $0.00
                  </span>
                ) : queryTokens > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowCostDetails((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50/60 px-2 py-0.5 text-[10px] font-medium text-zinc-800 transition hover:bg-orange-100"
                  >
                    <FileText className="h-2.5 w-2.5 text-orange-600" />
                    Details &middot; {queryTokens.toLocaleString()} tok &middot; $
                    {queryCost.toFixed(5)}
                    {showCostDetails ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                ) : null)}
              <span className="text-[10px] text-zinc-400">
                {formatTime(message.created_at)}
              </span>
            </div>
          </div>

          {isAdmin && inferredMood && (
            <p className="mt-1.5 text-[10px] text-zinc-500">
              AI-evaluated mood: {inferredMood.replace("_", " ")} (rate directly above)
            </p>
          )}

          {isAdmin && showCostDetails && stages.length > 0 && (
            <div className="mt-2.5 rounded-lg border border-orange-200/80 bg-orange-50/35 p-2.5 text-[11px] text-zinc-800">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="font-semibold text-zinc-950">Stage-wise Usage</span>
                {message.question_category && (
                  <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-medium text-orange-800">
                    {message.question_category}
                  </span>
                )}
              </div>
              <div className="space-y-1">
                {stages.map((s, idx) => (
                  <div
                    key={`${s.stage}-${idx}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="truncate font-mono text-[10px] text-zinc-800">
                      {s.stage}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-zinc-600">
                      {s.inputTokens} in / {s.outputTokens} out &middot; $
                      {s.costUsd.toFixed(6)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
