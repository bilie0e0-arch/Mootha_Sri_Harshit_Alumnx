/**
 * What this file does:
 * Stage 3 of our chat pipeline: generates concise, warm, advisor-like replies
 * strictly grounded in the Knowledge Base sections retrieved in Stage 2 (plus any
 * active resume profile or live job search context). Supports both standard and
 * live-streaming generation.
 */

import { callGeminiText, callGeminiTextStream } from "@/lib/gemini";
import { getAbstentionReply } from "@/lib/kb/loader";
import type { ClassificationResult } from "@/lib/agent/classifier";
import type { RankedJobCard, ResumeProfile, StageUsageRecord } from "@/types";

export const RESPONDER_SYSTEM_PROMPT = `You are the Alumnx AI Labs Assistant. Speak naturally like a thoughtful human advisor—warm, concise, and direct.

CORE PRINCIPLES:
1. Scope & Grounding: Answer using only the provided context (program info, resume, or job listings). Never invent fees, dates, names, policies, or URLs, and politely decline unrelated off-topic requests.
2. Accuracy & Candor: Keep exact figures, tax breakdowns, dates, timings, eligibility statements, and policy disclaimers accurate as documented, and correct wrong user assumptions politely.
3. Conflicts & Gaps: Prioritize the active schedule when sources conflict and note the discrepancy briefly. If something is missing (without turning an undocumented topic into a negative claim), say warmly that you don't have those details and share the support contact—never mention internal phrases like "Knowledge Base" or "provided context".
4. Natural Flow: Answer only what was asked without dumping extra sections or repeating earlier turns; keep the depth and format natural to the question.
5. Interpret typos, shorthand, and informal phrasing generously when matching them to context.`;

export interface ResponderParams {
  userMessage: string;
  recentHistory: Array<{ role: "user" | "assistant"; content: string }>;
  classification: ClassificationResult;
  kbContext: string;
  activeResumeProfile: ResumeProfile | null;
  liveJobsContext?: RankedJobCard[] | null;
}

function getDeterministicStage3Reply(params: ResponderParams): string | null {
  // Pure greeting / small-talk handled naturally in 1 LLM call by Stage 1
  if (
    params.classification.small_talk_reply &&
    params.classification.relevant_kb_sections.length === 0 &&
    !params.classification.requires_abstention
  ) {
    return params.classification.small_talk_reply;
  }

  // Confirmed genuine KB gaps / off-topic asks return warm deterministic templates
  if (params.classification.requires_abstention) {
    return getAbstentionReply(params.classification.intent === "out_of_domain");
  }

  // Helpful prompt when user asks how to submit a resume
  if (
    params.classification.intent === "resume_upload_prompt" ||
    (params.classification.category === "Job Opportunities" &&
      !params.activeResumeProfile &&
      !params.classification.job_keyword_query &&
      /\b(resume|cv)\b/i.test(params.userMessage))
  ) {
    return "Sure! Please upload your resume in **PDF** or **Word (.docx)** format (up to 4 MB) using the attachment button below, and I'll analyze your skills and find matching roles on the Alumnx Jobs portal.";
  }

  // Offline fallback when keyword job search runs without live MCP attached
  if (
    params.classification.job_keyword_query &&
    (!params.liveJobsContext || params.liveJobsContext.length === 0)
  ) {
    return `You can explore **${params.classification.job_keyword_query}** openings on the Alumnx Jobs portal at https://alumnx.com/jobs (or attach your PDF/Word resume here so I can match and rank roles for you).`;
  }

  return null;
}

function buildResponderPrompt(params: ResponderParams): string {
  const historyBlock =
    params.recentHistory.length > 0
      ? params.recentHistory
          .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 500)}`)
          .join("\n")
      : "(Start of conversation)";

  const resumeBlock = params.activeResumeProfile
    ? `\n=== ACTIVE CANDIDATE RESUME PROFILE ===\n${JSON.stringify(params.activeResumeProfile, null, 2)}`
    : "";

  const jobsBlock =
    params.liveJobsContext && params.liveJobsContext.length > 0
      ? `\n=== LIVE ALUMNX JOBS PORTAL MATCHES ===\n${JSON.stringify(params.liveJobsContext, null, 2)}`
      : "";

  const partialHint =
    params.classification.abstention_mode === "partial"
      ? "\nMixed-query note: Answer the documented part accurately, clearly say you do not have details on the remaining undocumented part, and share the support contact (without mentioning 'Knowledge Base')."
      : "";

  return `Conversation history:
${historyBlock}

Detected category: ${params.classification.category}
Detected intent: ${params.classification.intent}
Tracked entities: ${JSON.stringify(params.classification.entities)}${partialHint}

${params.kbContext ? params.kbContext : "(No KB section required for this turn)"}${resumeBlock}${jobsBlock}

User's latest message:
"${params.userMessage}"

Reply naturally and concisely:`;
}

export async function generateGroundedResponse(
  params: ResponderParams
): Promise<{ draftText: string; usage: StageUsageRecord | null }> {
  const fastReply = getDeterministicStage3Reply(params);
  if (fastReply !== null) {
    return { draftText: fastReply, usage: null };
  }

  const { text, usage } = await callGeminiText({
    stage: "grounded_generation",
    systemInstruction: RESPONDER_SYSTEM_PROMPT,
    prompt: buildResponderPrompt(params),
    temperature: 0.2,
  });

  return { draftText: text, usage };
}

export async function generateGroundedResponseStream(
  params: ResponderParams & { onDelta: (chunkText: string) => void }
): Promise<{ draftText: string; usage: StageUsageRecord | null }> {
  const fastReply = getDeterministicStage3Reply(params);
  if (fastReply !== null) {
    params.onDelta(fastReply);
    return { draftText: fastReply, usage: null };
  }

  const { text, usage } = await callGeminiTextStream({
    stage: "grounded_generation",
    systemInstruction: RESPONDER_SYSTEM_PROMPT,
    prompt: buildResponderPrompt(params),
    temperature: 0.2,
    onDelta: params.onDelta,
  });

  return { draftText: text, usage };
}
