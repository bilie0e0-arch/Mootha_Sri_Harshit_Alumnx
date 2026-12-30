/**
 * What this file does:
 * Stage 3 of our chat pipeline: generates concise, helpful, WhatsApp-style replies
 * strictly grounded in the Knowledge Base sections retrieved in Stage 2 (plus any
 * active resume profile or live job search context).
 */

import { callGeminiText } from "@/lib/gemini";
import { getAbstentionReply } from "@/lib/kb/loader";
import type { ClassificationResult } from "@/lib/agent/classifier";
import type { RankedJobCard, ResumeProfile, StageUsageRecord } from "@/types";

const RESPONDER_SYSTEM_PROMPT = `You are the official Alumnx AI Labs Assistant inside a WhatsApp-style chat.

STRICT GROUNDING RULES:
1. Answer ONLY using facts from the PROVIDED KNOWLEDGE BASE CONTEXT (or the provided Resume/Jobs context).
2. NEVER invent prices, dates, policies, names, or URLs from general knowledge.
3. If the answer is missing from the provided context, clearly say it is not available in the Alumnx AI Labs Knowledge Base and share support@alumnx.com / +91 99490 14298.
4. Keep replies clear, warm, structured with short bullets when helpful, and preserve exact KB phrasing for dates (e.g. "18 Jan to 26 Feb 2027", "27 Feb 2027"), durations (e.g. "6 weeks"), timings (e.g. "9:00 to 10:00 PM IST", "11:00 AM to 1:00 PM"), eligibility ("No prior AI experience needed" / "No prior AI or technical experience"), and disclaimers ("not investment advice").
5. Dummy-data protection: Never claim Alumnx offers a "12-week AI FDE Apprenticeship" or starts on "Jan 19, 2027". The real program is the 6-week "AI FDE Accelerator" starting 18 Jan to 26 Feb 2027.
6. Conflict transparency: If asked about FDE Talent Hunt start/results dates, state the current Participant Guide schedule (launched 29 Dec 2026, results 7 Jan 2027) and briefly note that the older overview doc listed 28 Dec / 6 Jan.
7. Job guarantee policy: Always state clearly that Alumnx AI Labs does not guarantee a job—they guarantee real projects and placement/referral support for deserving candidates.`;

export async function generateGroundedResponse(params: {
  userMessage: string;
  recentHistory: Array<{ role: "user" | "assistant"; content: string }>;
  classification: ClassificationResult;
  kbContext: string;
  activeResumeProfile: ResumeProfile | null;
  liveJobsContext?: RankedJobCard[] | null;
}): Promise<{ draftText: string; usage: StageUsageRecord | null }> {
  // Fast, zero-hallucination path for confirmed genuine KB gaps
  if (params.classification.requires_abstention) {
    return {
      draftText: getAbstentionReply(),
      usage: null,
    };
  }

  // Helpful deterministic prompt when user asks how to submit a resume
  if (
    params.classification.intent === "resume_upload_prompt" ||
    (params.classification.category === "Job Opportunities" &&
      !params.activeResumeProfile &&
      !params.classification.job_keyword_query &&
      /\b(resume|cv)\b/i.test(params.userMessage))
  ) {
    return {
      draftText:
        "Sure! Please upload your resume in **PDF** or **Word (.docx)** format (up to 4 MB) using the attachment button below, and I'll analyze your skills and find matching roles on the Alumnx Jobs portal.",
      usage: null,
    };
  }

  // Fallback text when a keyword job search runs without live MCP attached (e.g. offline eval)
  if (
    params.classification.job_keyword_query &&
    (!params.liveJobsContext || params.liveJobsContext.length === 0)
  ) {
    return {
      draftText: `You can explore **${params.classification.job_keyword_query}** openings on the Alumnx Jobs portal at https://alumnx.com/jobs (or attach your PDF/Word resume here so I can match and rank roles for you).`,
      usage: null,
    };
  }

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

  const prompt = `Conversation history:
${historyBlock}

Detected category: ${params.classification.category}
Detected intent: ${params.classification.intent}
Tracked entities: ${JSON.stringify(params.classification.entities)}

${params.kbContext ? params.kbContext : "(No KB section required for this turn)"}${resumeBlock}${jobsBlock}

User's latest message:
"${params.userMessage}"

Write a helpful, strictly grounded WhatsApp reply:`;

  const { text, usage } = await callGeminiText({
    stage: "grounded_generation",
    systemInstruction: RESPONDER_SYSTEM_PROMPT,
    prompt,
    temperature: 0.15,
  });

  return { draftText: text, usage };
}
