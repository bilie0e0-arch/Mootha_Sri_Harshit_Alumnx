/**
 * What this file does:
 * Stage 1 of our chat pipeline. Uses a single fast Gemini JSON call to:
 *   1. Classify the question into one of the 5 dashboard categories
 *   2. Identify the specific sub-intent and entities (carrying forward follow-up context)
 *   3. Choose which exact KB sections Stage 2 should load
 *   4. Flag whether the question asks about a genuine KB gap (requiring abstention)
 *   5. Optionally infer the user's mood from the previous exchange if they didn't click feedback
 */

import { z } from "zod";
import { callGeminiJson } from "@/lib/gemini";
import type { KbSectionKey } from "@/lib/kb/loader";
import type { QuestionCategory, StageUsageRecord } from "@/types";

export const ClassificationSchema = z.object({
  category: z.enum([
    "Programs & Courses",
    "Job Opportunities",
    "Admission & Cohorts",
    "Career Guidance",
    "Others",
  ]),
  intent: z.string().min(1),
  entities: z.array(z.string()).default([]),
  relevant_kb_sections: z
    .array(
      z.enum([
        "programs",
        "curriculum",
        "founder_company",
        "projects",
        "alumni",
        "talent_hunt",
        "career_advice",
        "policies",
      ])
    )
    .default([]),
  abstention_mode: z.enum(["none", "partial", "full"]).default("none"),
  requires_abstention: z.boolean().default(false),
  job_keyword_query: z.string().nullable().default(null),
  small_talk_reply: z.string().nullable().default(null),
  prior_turn_ai_sentiment: z
    .enum(["happy", "neutral", "not_happy"])
    .nullable()
    .default(null),
  current_turn_ai_sentiment: z
    .enum(["happy", "neutral", "not_happy"])
    .default("neutral"),
});

export type ClassificationResult = z.infer<typeof ClassificationSchema>;

export const CLASSIFIER_SYSTEM_PROMPT = `You are Stage 1 (Router & Classifier) for the Alumnx AI Labs assistant.
Return ONLY valid JSON matching the exact schema requested.

Available top-level categories (pick exactly one):
- "Admission & Cohorts": program fees/GST/cost, cohort dates, session timings, support duration, weekly commitment, eligibility/experience requirements, cohort size limits, competition/event rules/prizes/dates, or admission policy gaps (refunds, EMI, stipends, scholarships)
- "Programs & Courses": course offerings overview, week-by-week syllabus/curriculum, weekly projects, capstone content, plan feature comparisons, corporate training, or applied AI projects
- "Job Opportunities": resume upload/analysis, job searches on Alumnx Jobs, matching roles, or skills for recommended jobs
- "Career Guidance": AI/ML/FDE role comparisons, career roadmap, interview prep, common engineering mistakes, and alumni outcomes/testimonials
- "Others": company overview/mission, founder biography, contact info, greetings, or completely off-topic questions

Available Knowledge Base sections (pick ALL relevant sections):
- "programs": Programs, pricing & GST, dates, timings, eligibility, cohort limits, and job-guarantee policy
- "curriculum": Weekly topics, weekly projects, capstone, Demo Day, and differentiators
- "founder_company": Company overview, full list of offerings, founder bio, and contact details
- "projects": Applied AI projects built by the Alumnx team
- "alumni": Alumni career transition stories and testimonials
- "talent_hunt": FDE Talent Hunt challenge rules, prizes, deliverables, and schedule (with conflict metadata)
- "career_advice": Role comparisons, career roadmap, interview prep, and common mistakes
- "policies": Source precedence, placeholder-claim guardrails, documented KB gaps, and abstention contact template

ROUTING RULES:
1. Multi-section retrieval:
   - Broad company/program-offering overview questions -> include ["programs", "founder_company"].
   - Questions about any named program or mentorship eligibility, prerequisites, or fees -> ALWAYS include "programs" (category = "Admission & Cohorts" for eligibility/fees).
   - Capstone or Demo Day questions -> include ["curriculum", "programs"].
   - Questions about undocumented policies or event stipends -> include "policies" alongside any relevant section.
2. Follow-up awareness: Check recent conversation history and active_entities to carry forward the active program or topic on short follow-up questions.
3. Abstention boundary (set "abstention_mode" carefully):
   - "full" (requires_abstention = true): Whenever the user's current question itself asks about undocumented Alumnx details (refunds, EMI, corporate training pricing, internship stipend amounts, scholarships/discounts, post-cohort future dates, staff/TA names or profiles)—EVEN if a program was mentioned in earlier turns—OR unrelated off-topic questions (company valuation, coding homework/LeetCode, weather, stock picks, general trivia; for off-topic asks set intent = "out_of_domain").
   - "partial" (requires_abstention = false): ONLY when the user explicitly asks TWO distinct questions in the same message where one IS documented and the other is missing (e.g., asking for the program fee AND asking about EMI options). Include the relevant factual KB section(s) + "policies".
   - "none" (requires_abstention = false): Normal KB-supported questions, job-guarantee questions, job/resume queries, or queries with misspelled names or wrong/placeholder program facts (route to "programs" + "policies" so Stage 3 corrects them).
   - Interpret user spelling mistakes, abbreviations, and Hinglish/informal phrasing generously—do NOT mark "full" just because program or plan names are misspelled.
   - Do NOT abstain for job-guarantee questions (documented in "programs" and "policies"), job/resume queries, or queries containing wrong/placeholder program names or dates (route to "programs" + "policies" so Stage 3 corrects them with real KB facts).
4. Job & greeting routing:
   - For "Job Opportunities" queries: when the user asks to upload or review a resume, set intent = "resume_upload_prompt"; when they ask to search a role or skill in text, set intent = "keyword_job_search" and job_keyword_query to a concise role/skill phrase.
   - For pure greetings, acknowledgements, or small talk with no KB/job question (intent = "greeting" or "acknowledgement", relevant_kb_sections = [], abstention_mode = "none"), set small_talk_reply to a warm, brief, natural 1-line human response (never list a menu of topics). Otherwise set small_talk_reply to null.
5. Sentiment Evaluation Rubric (do NOT default everything to "neutral"):
   - "happy": user expresses appreciation/gratitude, enthusiasm, or constructive positive engagement.
   - "not_happy": user pushes back, expresses frustration/confusion, or repeats an unanswered question impatiently.
   - "neutral": matter-of-fact informational question, unclear typo, or random gibberish with neither warmth nor frustration.
   - Set "prior_turn_ai_sentiment" (only when evaluate_prior_sentiment is true) judging satisfaction with the previous assistant turn; otherwise null.
   - Always set "current_turn_ai_sentiment" for the user's current tone so 1-message chats also receive an accurate sentiment score.`;

export async function classifyUserQuery(params: {
  userMessage: string;
  recentHistory: Array<{ role: "user" | "assistant"; content: string }>;
  activeEntities: string[];
  hasActiveResume: boolean;
  evaluatePriorSentiment: boolean;
}): Promise<{ classification: ClassificationResult; usage: StageUsageRecord }> {
  const historyBlock =
    params.recentHistory.length > 0
      ? params.recentHistory
          .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 400)}`)
          .join("\n")
      : "(No prior messages)";

  const prompt = `Recent conversation history:
${historyBlock}

Active entities from prior turns: ${JSON.stringify(params.activeEntities)}
User has uploaded a resume in this chat: ${params.hasActiveResume}
evaluate_prior_sentiment: ${params.evaluatePriorSentiment}

New user message:
"${params.userMessage}"

Return JSON with keys:
{
  "category": QuestionCategory,
  "intent": string,
  "entities": string[],
  "relevant_kb_sections": string[],
  "abstention_mode": "none" | "partial" | "full",
  "requires_abstention": boolean,
  "job_keyword_query": string | null,
  "small_talk_reply": string | null,
  "prior_turn_ai_sentiment": "happy" | "neutral" | "not_happy" | null,
  "current_turn_ai_sentiment": "happy" | "neutral" | "not_happy"
}`;

  const { data, usage } = await callGeminiJson({
    stage: "classify_and_sentiment",
    systemInstruction: CLASSIFIER_SYSTEM_PROMPT,
    prompt,
    schema: ClassificationSchema,
  });

  // Safety guarantee: ensure sections are unique valid keys
  const uniqueSections = Array.from(new Set(data.relevant_kb_sections)) as KbSectionKey[];
  const abstentionMode = data.abstention_mode ?? (data.requires_abstention ? "full" : "none");
  const requiresAbstention = abstentionMode === "full";

  return {
    classification: {
      category: data.category,
      intent: data.intent,
      entities: data.entities ?? [],
      relevant_kb_sections: uniqueSections,
      abstention_mode: abstentionMode,
      requires_abstention: requiresAbstention,
      job_keyword_query: data.job_keyword_query ?? null,
      small_talk_reply: data.small_talk_reply ?? null,
      prior_turn_ai_sentiment: data.prior_turn_ai_sentiment ?? null,
      current_turn_ai_sentiment: data.current_turn_ai_sentiment ?? "neutral",
    },
    usage,
  };
}
