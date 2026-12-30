/**
 * What this file does:
 * Cleanly orchestrates all 4 stages of the Knowledge-Grounded Chat Pipeline:
 *   Stage 1 -> Classify intent, category, entities, sections, and prior-turn mood
 *   Stage 2 -> Deterministically load intact KB sections (no vector DB)
 *   Stage 3 -> Generate concise grounded reply
 *   Stage 4 -> Validate facts, block dummy data, and enforce abstention rules
 * Both /api/chat and our 45-question eval runner call this exact function.
 */

import { classifyUserQuery, type ClassificationResult } from "@/lib/agent/classifier";
import { generateGroundedResponse } from "@/lib/agent/responder";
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
}

export interface ChatPipelineOutput {
  replyText: string;
  classification: ClassificationResult;
  retrievedSections: KbSectionKey[];
  validation: ValidationReport;
  liveJobs: RankedJobCard[];
  usageStages: StageUsageRecord[];
}

export async function runChatPipeline(input: ChatPipelineInput): Promise<ChatPipelineOutput> {
  const usageStages: StageUsageRecord[] = [];

  // Stage 1: Understand category, sub-intent, entities, and prior-turn mood
  const { classification, usage: stage1Usage } = await classifyUserQuery({
    userMessage: input.userMessage,
    recentHistory: input.recentHistory,
    activeEntities: input.activeEntities,
    hasActiveResume: Boolean(input.activeResumeProfile),
    evaluatePriorSentiment: input.evaluatePriorSentiment,
  });
  usageStages.push(stage1Usage);

  // Stage 2: Deterministic Retrieval Controller (0 tokens, intact KB files)
  const retrievedSections = classification.requires_abstention
    ? Array.from(new Set<KbSectionKey>(["policies", ...classification.relevant_kb_sections]))
    : classification.relevant_kb_sections;

  const kbContext = loadKbSections(retrievedSections);

  // Optional live MCP keyword search when user asks about jobs in text chat
  let liveJobs: RankedJobCard[] = [];
  if (
    classification.category === "Job Opportunities" &&
    classification.job_keyword_query &&
    input.optionalJobSearch
  ) {
    try {
      liveJobs = await input.optionalJobSearch(classification.job_keyword_query);
    } catch {
      // If MCP times out during text chat, Stage 3 still responds cleanly
      liveJobs = [];
    }
  }

  // Stage 3: Grounded Response Generator
  const { draftText, usage: stage3Usage } = await generateGroundedResponse({
    userMessage: input.userMessage,
    recentHistory: input.recentHistory,
    classification,
    kbContext,
    activeResumeProfile: input.activeResumeProfile,
    liveJobsContext: liveJobs,
  });
  if (stage3Usage) {
    usageStages.push(stage3Usage);
  }

  // Stage 4: Grounding & Policy Validator (deterministic guard)
  const validation = validateGroundedResponse({
    draftText,
    classification,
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
