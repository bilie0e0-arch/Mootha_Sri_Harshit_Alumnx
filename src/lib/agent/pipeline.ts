/**
 * What this file does:
 * Cleanly orchestrates all 4 stages of the Knowledge-Grounded Chat Pipeline:
 *   Stage 1 -> Classify intent, category, entities, sections, small-talk, and mood
 *   Stage 2 -> Deterministically load intact KB sections (no vector DB)
 *   Stage 3 -> Generate concise grounded reply (standard or live-streamed)
 *   Stage 4 -> Validate facts, block unverified amounts/claims, and enforce policy rules
 */

import { classifyUserQuery, type ClassificationResult } from "@/lib/agent/classifier";
import {
  generateGroundedResponse,
  generateGroundedResponseStream,
} from "@/lib/agent/responder";
import { loadKbSections, type KbSectionKey } from "@/lib/kb/loader";
import { validateGroundedResponse, type ValidationReport } from "@/lib/kb/validator";
import type { RankedJobCard, ResumeProfile, StageUsageRecord } from "@/types";

export interface ChatPipelineInput {
  userMessage: string;
  recentHistory: Array<{ role: "user" | "assistant"; content: string }>;
  activeEntities: string[];
  activeResumeProfile: ResumeProfile | null;
  evaluatePriorSentiment: boolean;
  optionalJobSearch?: (keyword: string) => Promise<RankedJobCard[]>;
  onStageStatus?: (status: string) => void;
  onTextDelta?: (chunkText: string) => void;
}

export interface ChatPipelineOutput {
  replyText: string;
  classification: ClassificationResult;
  retrievedSections: KbSectionKey[];
  validation: ValidationReport;
  liveJobs: RankedJobCard[];
  usageStages: StageUsageRecord[];
}

/** Runs the 4-stage pipeline: classify, load KB sections, stream/generate reply, and validate policy. */
export async function runChatPipeline(input: ChatPipelineInput): Promise<ChatPipelineOutput> {
  const usageStages: StageUsageRecord[] = [];

  input.onStageStatus?.("Understanding your question...");

  // Stage 1: Understand category, sub-intent, entities, small talk, and mood
  const { classification, usage: stage1Usage } = await classifyUserQuery({
    userMessage: input.userMessage,
    recentHistory: input.recentHistory,
    activeEntities: input.activeEntities,
    hasActiveResume: Boolean(input.activeResumeProfile),
    evaluatePriorSentiment: input.evaluatePriorSentiment,
  });
  usageStages.push(stage1Usage);

  // Stage 2: Deterministic Retrieval Controller (0 tokens, intact KB files)
  const baseSections = classification.requires_abstention
    ? (["policies"] as KbSectionKey[])
    : classification.relevant_kb_sections;

  // Automatically include policies alongside program/talent_hunt sections so
  // source precedence and dummy-claim guards stay in KB data rather than prompts
  const retrievedSections =
    !classification.requires_abstention &&
    (baseSections.includes("programs") || baseSections.includes("talent_hunt")) &&
    !baseSections.includes("policies")
      ? ([...baseSections, "policies"] as KbSectionKey[])
      : baseSections;

  const kbContext = loadKbSections(retrievedSections);

  // Optional live MCP keyword search when user asks about jobs in text chat
  let liveJobs: RankedJobCard[] = [];
  if (
    classification.category === "Job Opportunities" &&
    classification.job_keyword_query &&
    input.optionalJobSearch
  ) {
    input.onStageStatus?.("Searching Alumnx Jobs...");
    try {
      liveJobs = await input.optionalJobSearch(classification.job_keyword_query);
    } catch {
      // If MCP times out during text chat, Stage 3 still responds cleanly
      liveJobs = [];
    }
  }

  // Stage 3: Grounded Response Generator (streamed live when onTextDelta is supplied)
  const responderArgs = {
    userMessage: input.userMessage,
    recentHistory: input.recentHistory,
    classification,
    kbContext,
    activeResumeProfile: input.activeResumeProfile,
    liveJobsContext: liveJobs,
  };

  const { draftText, usage: stage3Usage } = input.onTextDelta
    ? await generateGroundedResponseStream({
        ...responderArgs,
        onDelta: input.onTextDelta,
      })
    : await generateGroundedResponse(responderArgs);

  if (stage3Usage) {
    usageStages.push(stage3Usage);
  }

  // Stage 4: Deterministic Output Validation & Policy Enforcement
  const validation = validateGroundedResponse({
    draftText,
    classification,
    kbContext,
    userMessage: input.userMessage,
  });

  return {
    replyText: validation.finalText,
    classification,
    retrievedSections,
    validation,
    liveJobs,
    usageStages,
  };
}
