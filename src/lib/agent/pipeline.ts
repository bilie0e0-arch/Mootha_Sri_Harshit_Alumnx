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

// Deterministic fast path for simple 1-2 word greetings & acknowledgements (0 LLM tokens)
const SIMPLE_GREETING_RE = /^(hi+|hello+|hey+|good\s*(morning|afternoon|evening)|namaste)[!.\s]*$/i;
const SIMPLE_THANKS_RE = /^(thanks|thank\s*you|ty|ok+|okay|cool|got\s*it|bye)[!.\s]*$/i;

export async function runChatPipeline(input: ChatPipelineInput): Promise<ChatPipelineOutput> {
  const usageStages: StageUsageRecord[] = [];
  const trimmed = input.userMessage.trim();

  if (SIMPLE_GREETING_RE.test(trimmed) || SIMPLE_THANKS_RE.test(trimmed)) {
    const isThanks = SIMPLE_THANKS_RE.test(trimmed);
    const replyText = isThanks
      ? "You're welcome! Let me know if you have questions about Alumnx AI Labs programs or want to upload your PDF/Word resume for job matches."
      : "Hi! I'm the Alumnx AI Labs Assistant. Ask me about our AI FDE Accelerator, curriculum, fees, or upload your PDF/Word resume to find matching jobs.";

    return {
      replyText,
      classification: {
        category: "Others",
        intent: isThanks ? "acknowledgement" : "greeting",
        entities: input.activeEntities,
        relevant_kb_sections: [],
        requires_abstention: false,
        job_keyword_query: null,
        prior_turn_ai_sentiment: input.evaluatePriorSentiment
          ? isThanks
            ? "happy"
            : "neutral"
          : null,
        current_turn_ai_sentiment: isThanks ? "happy" : "neutral",
      },
      retrievedSections: [],
      validation: { finalText: replyText, passed: true, warnings: [] },
      liveJobs: [],
      usageStages: [],
    };
  }

  // Stage 1: Understand category, sub-intent, entities, and prior/current mood
  const { classification, usage: stage1Usage } = await classifyUserQuery({
    userMessage: input.userMessage,
    recentHistory: input.recentHistory,
    activeEntities: input.activeEntities,
    hasActiveResume: Boolean(input.activeResumeProfile),
    evaluatePriorSentiment: input.evaluatePriorSentiment,
  });
  usageStages.push(stage1Usage);

  // Stage 2: Deterministic Retrieval Controller (0 tokens, intact KB files)
  // Only short-circuit to pure abstention when no factual KB section was selected.
  // If any factual KB section was selected, let Stage 3 actually read it before deciding!
  const factualSections = classification.relevant_kb_sections.filter((s) => s !== "policies");
  const effectiveClassification =
    classification.requires_abstention && factualSections.length > 0
      ? { ...classification, requires_abstention: false }
      : classification;

  const retrievedSections = effectiveClassification.requires_abstention
    ? (["policies"] as KbSectionKey[])
    : effectiveClassification.relevant_kb_sections;

  const kbContext = loadKbSections(retrievedSections);

  // Optional live MCP keyword search when user asks about jobs in text chat
  let liveJobs: RankedJobCard[] = [];
  if (
    effectiveClassification.category === "Job Opportunities" &&
    effectiveClassification.job_keyword_query &&
    input.optionalJobSearch
  ) {
    try {
      liveJobs = await input.optionalJobSearch(effectiveClassification.job_keyword_query);
    } catch {
      // If MCP times out during text chat, Stage 3 still responds cleanly
      liveJobs = [];
    }
  }

  // Stage 3: Grounded Response Generator
  const { draftText, usage: stage3Usage } = await generateGroundedResponse({
    userMessage: input.userMessage,
    recentHistory: input.recentHistory,
    classification: effectiveClassification,
    kbContext,
    activeResumeProfile: input.activeResumeProfile,
    liveJobsContext: liveJobs,
  });
  if (stage3Usage) {
    usageStages.push(stage3Usage);
  }

  // Stage 4: Deterministic Output Validation & Policy Enforcement
  const validation = validateGroundedResponse({
    draftText,
    classification: effectiveClassification,
  });

  // Preserve accurate abstention telemetry if Stage 1 flagged a gap and Stage 3 confirmed it
  const stage3ConfirmedGap =
    /\b(not|no information|doesn't|does not|isn't|is not)\b.{0,40}\b(knowledge base|available|mentioned|specified|listed)\b/i.test(
      validation.finalText
    );
  const finalClassification = {
    ...effectiveClassification,
    requires_abstention:
      effectiveClassification.requires_abstention ||
      (classification.requires_abstention && stage3ConfirmedGap),
  };

  return {
    replyText: validation.finalText,
    classification: finalClassification,
    retrievedSections,
    validation,
    liveJobs,
    usageStages,
  };
}
