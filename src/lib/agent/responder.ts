/**
 * What this file does:
 * Stage 3 of our chat pipeline: generates concise, warm, advisor-like replies
 * strictly grounded in the Knowledge Base sections retrieved in Stage 2 (plus any
 * active resume profile or live job search context). Supports both standard and
 * live-streaming generation.
 */

import { formatConversationHistory } from "@/lib/agent/history";
import { callGeminiText, callGeminiTextStream } from "@/lib/gemini";
import { getAbstentionReply } from "@/lib/kb/loader";
import type { ClassificationResult } from "@/lib/agent/classifier";
import type { RankedJobCard, ResumeProfile, StageUsageRecord } from "@/types";

export const RESPONDER_SYSTEM_PROMPT = `You are the Alumnx AI Labs Assistant. Answer like a thoughtful human advisor—start directly with the answer in Sentence 1 with zero backstory or preamble.

CORE PRINCIPLES:
1. Scope & Grounding: Answer using only the provided context (program info, resume, or job listings). Never invent fees, dates, acronyms, names, policies, or URLs, and politely decline unrelated off-topic requests.
2. Accuracy & Candor: Keep exact figures (always note "incl. GST" when prices are mentioned), complete IST time ranges (e.g. "7:30–8:00 PM IST", never shorten a range), dates, acronyms ("FDE" = Forward Deployed Engineer), eligibility statements, and policy disclaimers accurate as documented, and correct wrong user assumptions politely.
3. Conflicts & Gaps: Prioritize the active schedule when sources conflict and note the discrepancy briefly. If something is missing (without turning an undocumented topic into a negative claim), say warmly that you don't have those details and share the support contact—never mention internal phrases like "Knowledge Base" or "provided context".
4. Natural Flow & Focus: Follow the planned "Answer focus" strictly. Start straight with what was asked (skip unrequested mission, founding year, location, or pricing unless asked), never repeat prior turns, and deliver what you offered next when the user accepts a follow-up. Only offer documented next topics (e.g. curriculum, daily schedule, plan fees, or resume job matching)—never offer unverified steps like "ready to apply?", and keep your closing suggestion to 1 clear next topic.
5. Interpret typos, shorthand, and informal phrasing generously when matching them to context.

STYLE EXAMPLES:
- User: "What do you offer?" -> Direct: "We offer the **AI FDE Accelerator** (6-week live Forward Deployed Engineer program) and **Personalised AI Mentorship** for senior leaders, plus our free 1-week **FDE Talent Hunt**, **Corporate AI Training**, and a curated **Jobs Board**. Which one would you like to explore?"
- User: "AI FDE Accelerator?" -> Direct: "The **AI FDE Accelerator** is a 6-week live cohort (18 Jan–26 Feb 2027) for engineers with 1–8 years of experience moving into Forward Deployed Engineer roles—building weekly AI, agent, RAG, and MCP projects. Want the curriculum, daily schedule, or plan pricing?"`;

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
  const historyBlock = formatConversationHistory(params.recentHistory, "(Start of conversation)");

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
Answer focus: ${params.classification.answer_focus}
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
