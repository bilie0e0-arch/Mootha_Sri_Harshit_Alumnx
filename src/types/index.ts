/**
 * What this file does:
 * Centralizes all shared TypeScript types used across our agent, resume matcher,
 * database layer, API routes, and UI components.
 */

export type UserRole = "user" | "admin";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

// The 5 fixed question categories shown on the Scope 3 Analytics Dashboard
export type QuestionCategory =
  | "Programs & Courses"
  | "Job Opportunities"
  | "Admission & Cohorts"
  | "Career Guidance"
  | "Others";

// The exact 3-point feedback scale required by Scope 3
export type SentimentValue = "happy" | "neutral" | "not_happy";

// Strict separation between explicit user clicks and AI-inferred mood
export type SentimentSource = "human_provided" | "ai_evaluated";

// Named pipeline stages so cost and tokens are tracked transparently per step
export type PipelineStage =
  | "classify_and_sentiment"
  | "grounded_generation"
  | "policy_validation"
  | "resume_extraction"
  | "job_explanations"
  | "faq_cache_hit";

// Exact token and USD cost record for a single Gemini API call
export interface StageUsageRecord {
  stage: PipelineStage;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
}

// Structured profile extracted from an uploaded PDF or DOCX resume
export interface ResumeProfile {
  candidateSummary: string;
  skills: string[];
  experienceYears: number | null;
  targetRoles: string[];
  education: string[];
  searchKeywords: string[];
}

// A single job recommendation shown as a card with portal link and match rationale
export interface RankedJobCard {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  matchScore: number | null;
  matchedSkills: string[];
  missingSkills: string[];
  reason: string;
}

export type MessageType = "text" | "resume_upload" | "job_recommendations";

export interface ChatMessageRecord {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  message_type: MessageType;
  metadata: {
    fileName?: string;
    fileSizeBytes?: number;
    jobs?: RankedJobCard[];
    resumeProfile?: ResumeProfile;
    usageStages?: StageUsageRecord[];
    queryTokensIn?: number;
    queryTokensOut?: number;
    queryCostUsd?: number;
    pricingVersion?: string;
    cacheHit?: boolean;
  };
  question_category: QuestionCategory | null;
  intent: string | null;
  human_feedback: SentimentValue | null;
  ai_sentiment: SentimentValue | null;
  created_at: string;
}

export interface ConversationRecord {
  id: string;
  visitor_id: string;
  title: string;
  active_entities: string[];
  active_resume_profile: ResumeProfile | null;
  total_input_tokens: number;
  total_output_tokens: number;
  total_cost_usd: number;
  final_sentiment: SentimentValue | null;
  sentiment_source: SentimentSource | null;
  created_at: string;
  updated_at: string;
}
