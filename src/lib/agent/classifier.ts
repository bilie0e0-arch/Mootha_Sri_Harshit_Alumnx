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
import type { QuestionCategory, SentimentValue, StageUsageRecord } from "@/types";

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
  requires_abstention: z.boolean().default(false),
  job_keyword_query: z.string().nullable().default(null),
  prior_turn_ai_sentiment: z
    .enum(["happy", "neutral", "not_happy"])
    .nullable()
    .default(null),
  current_turn_ai_sentiment: z
    .enum(["happy", "neutral", "not_happy"])
    .default("neutral"),
});

export type ClassificationResult = z.infer<typeof ClassificationSchema>;

const CLASSIFIER_SYSTEM_PROMPT = `You are Stage 1 (Router & Classifier) for the Alumnx AI Labs assistant.
Return ONLY valid JSON matching the exact schema requested.

Available top-level categories (pick exactly one using this clear boundary):
- "Admission & Cohorts": ANY question primarily about money/fees/GST/cost of a program, cohort start/end dates, session timings, support duration, weekly hours, eligibility/experience requirements, cohort size limits, FDE Talent Hunt rules/prizes/dates, or admission policy gaps (refund, EMI, stipends, scholarships)
- "Programs & Courses": course offerings overview, curriculum/week-by-week syllabus, weekly projects, Saturday capstone content, plan feature comparisons (Standard vs Placement features), corporate AI training, or applied AI projects
- "Job Opportunities": resume upload/analysis, job searches on Alumnx Jobs, matching roles, skills for recommended jobs
- "Career Guidance": FDE vs AI/ML/DS role advice, career roadmap, interview prep, common mistakes, and ALL alumni success stories
- "Others": about Alumnx AI Labs mission/overview, founder Vijender Pochampally bio, contact details, greetings, or completely unrelated off-topic questions

Available Knowledge Base sections (pick ALL relevant sections):
- "programs": AI FDE Accelerator (Standard ₹20,060 / Placement Support ₹25,000), Personalised AI Mentorship (₹1,25,000), dates (18 Jan–26 Feb 2027), timings, Demo Day (27 Feb 2027), eligibility, job-guarantee disclaimer
- "curriculum": Week 1–6 topics, weekly projects, Saturday AI Orchard Agent capstone & Demo Day (27 Feb 2027), differentiators
- "founder_company": About Alumnx AI Labs, full list of offerings (Programs, FDE Talent Hunt, Applied AI projects, Corporate AI training, Workshops, Jobs board, Blog), Vijender Pochampally bio, email/phone/address
- "projects": 5 applied-AI projects (pet vet WhatsApp agent, PDF RAG, algo trading, capacitor CV, farm yield drone)
- "alumni": 9 named alumni success stories (Deepanshu, Sravan, Sai Santhosh, Sowjanya, Naveen Hemanth, Vamsi Vardhan, Vishal Pund, Ramu Nukavarapu, Saathvik Sheerla)
- "talent_hunt": FDE Talent Hunt rules, solo participation, prizes, deliverables, schedule (including 28 vs 29 Dec / 6 vs 7 Jan conflict)
- "career_advice": Role differences (AI Eng / ML Eng / DS / FDE), 7-step roadmap, projects, interview prep, common mistakes, career stage advice
- "policies": Source precedence, dummy-data blocklist, known KB gaps, abstention contact template

CRITICAL RULES:
1. Multi-section retrieval:
   - "What programs does Alumnx offer?" -> include BOTH ["programs", "founder_company"].
   - Capstone / Demo Day questions -> include BOTH ["curriculum", "programs"].
   - Talent Hunt stipend questions -> set requires_abstention = true and include ["policies", "talent_hunt"].
2. Follow-up awareness: Look closely at recent conversation history and active_entities. If the user asks a short follow-up like "What about the one with placement?" or "What do we demo that Saturday?", carry forward the entity (e.g. "AI FDE Accelerator") and include the right KB section.
3. Genuine KB Gaps (set requires_abstention = true and include "policies"):
   - Refund or cancellation policy
   - EMI or installment payment options
   - Exact pricing for Corporate AI Training (category = "Programs & Courses")
   - Exact monthly stipend for the Talent Hunt internship (sections = ["policies", "talent_hunt"])
   - Student discounts or scholarships
   - Future cohort dates after February 2027
   - Names/salaries of Teaching Assistants
   - General world facts or unrelated trivia (stock prices, weather, politics, etc.)
4. IMPORTANT: Do NOT set requires_abstention = true for:
   - "Does Alumnx guarantee a job?" -> That IS answered in "programs" and "policies" (explicitly no guarantee!).
   - Dummy-trap questions mentioning "12-week AI FDE Apprenticeship" or "Jan 19, 2027" -> Set requires_abstention = false and include "programs" so Stage 3 corrects the user with real facts (AI FDE Accelerator, 6 weeks, 18 Jan 2027).
   - Job questions ("Can you review my resume?", "Search AI Engineer jobs") -> Set category = "Job Opportunities", requires_abstention = false. When asking to upload/review a resume, set intent = "resume_upload_prompt". When asking to search a role/skill, set intent = "keyword_job_search" and job_keyword_query = short phrase (e.g. "AI Engineer").
5. Sentiment Evaluation Rubric (do NOT lazily default everything to "neutral"):
   - "happy": user shows appreciation/gratitude ("thanks", "great", "awesome", "helpful", "got it"), enthusiasm ("nice, how do I join?", "cool, check my resume"), or constructive positive engagement.
   - "not_happy": user pushes back, expresses frustration/confusion ("that's wrong", "didn't answer my question", "not helpful", "too expensive", "useless", "still confused"), or repeats an unanswered question impatiently.
   - "neutral": plain, matter-of-fact transactional question with neither warmth nor frustration ("What is the fee?", "Where is the office?").
   - Set "prior_turn_ai_sentiment" (only when evaluate_prior_sentiment is true) judging how satisfied the user seems with the assistant's previous answer. Otherwise null.
   - Always set "current_turn_ai_sentiment" judging the user's current tone/engagement level so even 1-message chats receive a fair sentiment score.`;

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
  "requires_abstention": boolean,
  "job_keyword_query": string | null,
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

  return {
    classification: {
      category: data.category,
      intent: data.intent,
      entities: data.entities ?? [],
      relevant_kb_sections: uniqueSections,
      requires_abstention: data.requires_abstention ?? false,
      job_keyword_query: data.job_keyword_query ?? null,
      prior_turn_ai_sentiment: data.prior_turn_ai_sentiment ?? null,
      current_turn_ai_sentiment: data.current_turn_ai_sentiment ?? "neutral",
    },
    usage,
  };
}

export function normalizeSentiment(val: SentimentValue | null): SentimentValue | null {
  return val ?? null;
}
