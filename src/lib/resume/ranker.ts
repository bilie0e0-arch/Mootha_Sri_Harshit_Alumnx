/**
 * What this file does:
 * Deduplicates raw Alumnx Jobs MCP results and ranks them using a transparent,
 * deterministic 100-point scoring formula:
 *   - Skills Match:      40%
 *   - Experience Match:  25%
 *   - Role Relevance:    20%
 *   - Education Match:   15%
 * Gemini then writes concise, tailored 1-2 sentence explanations and skill gaps
 * for the top 5 roles—strictly preserving original MCP portal URLs.
 */

import { z } from "zod";
import { callGeminiJson } from "@/lib/gemini";
import type { RawPortalJob } from "@/lib/mcp/alumnxClient";
import type { RankedJobCard, ResumeProfile, StageUsageRecord } from "@/types";

const ExplainSchema = z.object({
  explanations: z.array(
    z.object({
      id: z.string(),
      missingSkills: z.array(z.string()).default([]),
      reason: z.string(),
    })
  ),
});

interface ScoredCandidate {
  job: RawPortalJob;
  matchScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  experienceNote: string;
}

/**
 * Removes duplicate job postings returned across resume + keyword MCP searches.
 */
export function deduplicateJobs(jobs: RawPortalJob[]): RawPortalJob[] {
  const seen = new Set<string>();
  const unique: RawPortalJob[] = [];

  for (const job of jobs) {
    const key =
      job.url && job.url !== "https://alumnx.com/jobs"
        ? job.url.toLowerCase()
        : `${job.title.toLowerCase()}::${job.company.toLowerCase()}`;

    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(job);
  }

  return unique;
}

/**
 * Parses rough min/max years of experience from Alumnx job text (e.g. "0-3 yrs", "Fresher", "3+ yrs").
 */
function scoreExperienceFit(jobText: string, candidateYears: number | null): {
  points: number;
  note: string;
} {
  const lower = jobText.toLowerCase();
  if (candidateYears === null) {
    return { points: 15, note: "Experience level not specified on resume" };
  }

  if (/\bfresher\b/.test(lower)) {
    const pts = candidateYears <= 2 ? 25 : 18;
    return { points: pts, note: "Role targets freshers/early career" };
  }

  const rangeMatch = lower.match(/(\d+)\s*[-–to]+\s*(\d+)\s*yrs?/);
  if (rangeMatch) {
    const minY = Number(rangeMatch[1]);
    const maxY = Number(rangeMatch[2]);
    if (candidateYears >= minY && candidateYears <= maxY) {
      return { points: 25, note: `Matches ${minY}-${maxY} yrs requirement` };
    }
    const gap = candidateYears < minY ? minY - candidateYears : candidateYears - maxY;
    return { points: Math.max(8, 25 - gap * 5), note: `Requires ${minY}-${maxY} yrs` };
  }

  const plusMatch = lower.match(/(\d+)\s*\+\s*yrs?/);
  if (plusMatch) {
    const minY = Number(plusMatch[1]);
    if (candidateYears >= minY) {
      return { points: 25, note: `Meets ${minY}+ yrs requirement` };
    }
    return { points: Math.max(8, 25 - (minY - candidateYears) * 6), note: `Requires ${minY}+ yrs` };
  }

  return { points: 18, note: "Aligned with general experience level" };
}

const SKILL_ALIASES: Record<string, string[]> = {
  js: ["javascript"],
  javascript: ["js"],
  ts: ["typescript"],
  typescript: ["ts"],
  py: ["python"],
  python: ["py"],
  reactjs: ["react", "react.js"],
  "react.js": ["react", "reactjs"],
  react: ["reactjs", "react.js"],
  nodejs: ["node", "node.js"],
  "node.js": ["node", "nodejs"],
  node: ["nodejs", "node.js"],
  nextjs: ["next.js", "next"],
  "next.js": ["nextjs", "next"],
  "rest api": ["rest apis", "restful api", "restful apis"],
  "rest apis": ["rest api", "restful api", "restful apis"],
  "restful apis": ["rest api", "rest apis", "restful api"],
  "restful api": ["rest api", "rest apis", "restful apis"],
  postgres: ["postgresql", "pgvector"],
  postgresql: ["postgres"],
  mongodb: ["mongo"],
  fastapi: ["fast api"],
  ml: ["machine learning"],
  "machine learning": ["ml"],
  dl: ["deep learning"],
  "deep learning": ["dl"],
  cv: ["computer vision"],
  "computer vision": ["cv"],
  nlp: ["natural language processing"],
  llm: ["llms", "large language models"],
  llms: ["llm", "large language models"],
  "ai agent": ["ai agents"],
  "ai agents": ["ai agent"],
};

/** Strips separators so variants like "Next.js" and "nextjs" match reliably. */
function normalizeCompactSkill(text: string): string {
  return text.toLowerCase().replace(/[.\s_-]+/g, "");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Checks if a skill or its common alias appears cleanly inside job or resume text. */
function skillAppearsInText(skill: string, lowerText: string, compactText: string): boolean {
  const lower = skill.trim().toLowerCase();
  if (!lower) return false;

  const variants = [lower, ...(SKILL_ALIASES[lower] ?? [])];
  for (const variant of variants) {
    // Use word boundaries for very short terms ("c", "r", "go", "js") to avoid substring false positives
    if (variant.length <= 2) {
      const boundaryRe = new RegExp(`(^|[^a-z0-9+#])${escapeRegex(variant)}([^a-z0-9+#]|$)`, "i");
      if (boundaryRe.test(lowerText)) return true;
    } else {
      if (lowerText.includes(variant)) return true;
      const compactVariant = normalizeCompactSkill(variant);
      if (compactVariant.length >= 3 && compactText.includes(compactVariant)) return true;
    }
  }
  return false;
}

/** Maps skill aliases (e.g. React / React.js) to one canonical deduplication key. */
function canonicalSkillKey(skill: string): string {
  const lower = skill.trim().toLowerCase();
  if (!lower) return "";
  const variants = [lower, ...(SKILL_ALIASES[lower] ?? [])]
    .map(normalizeCompactSkill)
    .filter(Boolean);
  return variants.sort()[0] ?? normalizeCompactSkill(lower);
}

/** Deduplicates matched skills and aliases while preserving first seen casing. */
function dedupeSkills(skills: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of skills) {
    const key = canonicalSkillKey(s);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * Transparent 100-point deterministic scorer:
 * Skills (40%) + Experience (25%) + Role Relevance (20%) + Education (15%).
 */
function computeWeightedScore(
  job: RawPortalJob,
  profile: ResumeProfile,
  candidateLowerText: string,
  compactCandidateText: string
): ScoredCandidate {
  const jobText = `${job.title} ${job.company} ${job.description} ${job.skills.join(" ")}`.toLowerCase();
  const compactJobText = normalizeCompactSkill(jobText);

  // 1. Skills Match (40 pts) — checks extracted skills + full resume text against job requirements
  const matchedFromProfile = profile.skills.filter((s) =>
    skillAppearsInText(s, jobText, compactJobText)
  );
  const matchedFromJobReq = job.skills.filter((req) =>
    skillAppearsInText(req, candidateLowerText, compactCandidateText)
  );
  const allMatched = dedupeSkills([...matchedFromProfile, ...matchedFromJobReq]);
  const missingFromJob = dedupeSkills(
    job.skills.filter((req) => !skillAppearsInText(req, candidateLowerText, compactCandidateText))
  );

  const skillDenominator = Math.max(3, Math.min(8, job.skills.length || 5));
  const skillPoints = Math.min(40, Math.round((allMatched.length / skillDenominator) * 40));

  // 2. Experience Match (25 pts)
  const exp = scoreExperienceFit(jobText, profile.experienceYears);

  // 3. Role Relevance (20 pts)
  const titleLower = job.title.toLowerCase();
  let rolePoints = 6; // base relevance from MCP retrieval
  for (const role of profile.targetRoles) {
    const words = role
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 2);
    const hits = words.filter((w) => titleLower.includes(w)).length;
    if (hits > 0) {
      rolePoints = Math.max(rolePoints, Math.min(20, 8 + Math.round((hits / Math.max(1, words.length)) * 12)));
    }
  }

  // 4. Education Match (15 pts — only differentiate when a posting explicitly asks for a degree)
  const hasEducation = profile.education.length > 0;
  const requiresSpecificDegree = /\b(phd|m\.tech|master|b\.tech|degree)\b/i.test(job.description);
  const eduPoints = requiresSpecificDegree ? (hasEducation ? 15 : 6) : 15;

  const totalScore = Math.min(99, Math.max(25, skillPoints + exp.points + rolePoints + eduPoints));

  return {
    job,
    matchScore: totalScore,
    matchedSkills: allMatched.slice(0, 6),
    missingSkills: missingFromJob.slice(0, 4),
    experienceNote: exp.note,
  };
}

/** Deduplicates, scores, sorts, and adds tailored 1-2 sentence rationales for the top jobs. */
export async function rankJobsForProfile(params: {
  profile: ResumeProfile;
  rawJobs: RawPortalJob[];
  resumeSearchText?: string;
  limit?: number;
}): Promise<{ rankedJobs: RankedJobCard[]; usage: StageUsageRecord | null }> {
  const limit = params.limit ?? 5;
  const uniqueJobs = deduplicateJobs(params.rawJobs);

  if (uniqueJobs.length === 0) {
    return { rankedJobs: [], usage: null };
  }

  const candidateLowerText = [
    params.profile.skills.join(" | "),
    params.profile.candidateSummary,
    params.resumeSearchText ?? "",
  ]
    .join(" | ")
    .toLowerCase();
  const compactCandidateText = normalizeCompactSkill(candidateLowerText);

  // Score every candidate deterministically and select the Top N (with consistent tie-breaking)
  const scoredTop = uniqueJobs
    .map((job) =>
      computeWeightedScore(job, params.profile, candidateLowerText, compactCandidateText)
    )
    .sort(
      (a, b) =>
        b.matchScore - a.matchScore ||
        a.job.title.localeCompare(b.job.title) ||
        a.job.id.localeCompare(b.job.id)
    )
    .slice(0, limit);

  // Ask Gemini only to write concise, human-friendly match explanations (keeping deterministic scores & URLs)
  try {
    const { data, usage } = await callGeminiJson({
      stage: "job_explanations",
      systemInstruction: `You are an AI career advisor writing concise 1-2 sentence explanations for why each pre-scored job fits a candidate.
Only include "missingSkills" that are genuinely absent from Candidate Skills—never list aliases of skills the candidate already has (e.g. if candidate has React, never list React.js).
Return valid JSON: { "explanations": [{ "id": "...", "missingSkills": ["..."], "reason": "..." }] }`,
      prompt: `Candidate Summary: ${params.profile.candidateSummary}
Candidate Skills: ${params.profile.skills.join(", ")}
Candidate Experience Years: ${params.profile.experienceYears ?? "Not stated"}

Top ${scoredTop.length} Scored Roles:
${JSON.stringify(
  scoredTop.map((s) => ({
    id: s.job.id,
    title: s.job.title,
    company: s.job.company,
    score: s.matchScore,
    matchedSkills: s.matchedSkills,
    missingSkills: s.missingSkills,
    experienceNote: s.experienceNote,
  })),
  null,
  2
)}`,
      schema: ExplainSchema,
    });

    const expById = new Map(data.explanations.map((e) => [e.id, e]));
    const cards: RankedJobCard[] = scoredTop.map((s) => {
      const llmNote = expById.get(s.job.id);
      const rawMissing =
        llmNote?.missingSkills && llmNote.missingSkills.length > 0
          ? llmNote.missingSkills
          : s.missingSkills;

      // Never show any skill gap that already appears in extracted skills, aliases, or resume text
      const verifiedMissing = dedupeSkills(
        rawMissing.filter(
          (gap) => !skillAppearsInText(gap, candidateLowerText, compactCandidateText)
        )
      ).slice(0, 4);

      return {
        id: s.job.id,
        title: s.job.title,
        company: s.job.company,
        location: s.job.location,
        url: s.job.url,
        matchScore: s.matchScore,
        matchedSkills: s.matchedSkills,
        missingSkills: verifiedMissing,
        reason:
          llmNote?.reason ||
          `${s.experienceNote}. Matched skills: ${s.matchedSkills.join(", ") || "core profile"}.`,
      };
    });

    return { rankedJobs: cards, usage };
  } catch {
    // Deterministic fallback preserves full ranked cards & URLs even if Gemini explanation fails
    const fallbackCards: RankedJobCard[] = scoredTop.map((s) => ({
      id: s.job.id,
      title: s.job.title,
      company: s.job.company,
      location: s.job.location,
      url: s.job.url,
      matchScore: s.matchScore,
      matchedSkills: s.matchedSkills,
      missingSkills: s.missingSkills,
      reason:
        s.matchedSkills.length > 0
          ? `${s.experienceNote}. Matches ${s.matchedSkills.slice(0, 4).join(", ")}.`
          : `${s.experienceNote}. Aligned with your target roles.`,
    }));

    return { rankedJobs: fallbackCards, usage: null };
  }
}
