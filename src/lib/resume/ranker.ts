/**
 * What this file does:
 * Deduplicates raw Alumnx Jobs results, pre-scores them against the candidate's
 * skills, and uses Gemini to re-rank the best matches with clear match rationale
 * and skill highlights—while strictly preserving exact portal URLs.
 */

import { z } from "zod";
import { callGeminiJson } from "@/lib/gemini";
import type { RawPortalJob } from "@/lib/mcp/alumnxClient";
import type { RankedJobCard, ResumeProfile, StageUsageRecord } from "@/types";

const RerankSchema = z.object({
  ranked: z.array(
    z.object({
      id: z.string(),
      matchScore: z.number().min(0).max(100),
      matchedSkills: z.array(z.string()).default([]),
      missingSkills: z.array(z.string()).default([]),
      reason: z.string(),
    })
  ),
});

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
 * Fast deterministic overlap score so we only send the top ~12 candidates to Gemini
 * for deep re-ranking and explanation (saves tokens and cuts latency).
 */
function quickSkillOverlapScore(job: RawPortalJob, profile: ResumeProfile): number {
  const haystack = `${job.title} ${job.description} ${job.skills.join(" ")}`.toLowerCase();
  let hits = 0;

  for (const skill of profile.skills) {
    if (skill.length > 1 && haystack.includes(skill.toLowerCase())) {
      hits += 2;
    }
  }
  for (const role of profile.targetRoles) {
    if (role.length > 2 && job.title.toLowerCase().includes(role.toLowerCase())) {
      hits += 3;
    }
  }

  return hits;
}

export async function rankJobsForProfile(params: {
  profile: ResumeProfile;
  rawJobs: RawPortalJob[];
  limit?: number;
}): Promise<{ rankedJobs: RankedJobCard[]; usage: StageUsageRecord | null }> {
  const limit = params.limit ?? 5;
  const uniqueJobs = deduplicateJobs(params.rawJobs);

  if (uniqueJobs.length === 0) {
    return { rankedJobs: [], usage: null };
  }

  // Sort deterministically first and keep at most 12 candidates for LLM re-ranking
  const topCandidates = [...uniqueJobs]
    .sort((a, b) => quickSkillOverlapScore(b, params.profile) - quickSkillOverlapScore(a, params.profile))
    .slice(0, 12);

  try {
    const { data, usage } = await callGeminiJson({
      stage: "job_reranking",
      systemInstruction: `You are a technical recruiter ranking jobs from the Alumnx Jobs portal for a candidate.
Select the top ${limit} best-fitting roles based strictly on skills, role alignment, and experience level.
Return valid JSON: { "ranked": [{ "id": "...", "matchScore": 0-100, "matchedSkills": [...], "missingSkills": [...], "reason": "1-2 concise sentences explaining fit" }] }`,
      prompt: `Candidate Profile:
${JSON.stringify(params.profile, null, 2)}

Candidate Job Pool:
${JSON.stringify(
  topCandidates.map((j) => ({
    id: j.id,
    title: j.title,
    company: j.company,
    location: j.location,
    skills: j.skills,
    description: j.description.slice(0, 400),
  })),
  null,
  2
)}`,
      schema: RerankSchema,
    });

    // Map ranked explanations back onto the canonical raw job objects so URLs are never altered
    const jobById = new Map(topCandidates.map((j) => [j.id, j]));
    const cards: RankedJobCard[] = [];

    for (const item of data.ranked) {
      const original = jobById.get(item.id);
      if (!original) continue;
      cards.push({
        id: original.id,
        title: original.title,
        company: original.company,
        location: original.location,
        url: original.url,
        matchScore: Math.round(item.matchScore),
        matchedSkills: item.matchedSkills ?? [],
        missingSkills: item.missingSkills ?? [],
        reason: item.reason,
      });
      if (cards.length >= limit) break;
    }

    if (cards.length > 0) {
      return { rankedJobs: cards, usage };
    }
  } catch {
    // Graceful fallback below if re-ranking JSON fails
  }

  // Deterministic fallback if Gemini re-ranker fails
  const fallbackCards: RankedJobCard[] = topCandidates.slice(0, limit).map((job) => {
    const haystack = `${job.title} ${job.description} ${job.skills.join(" ")}`.toLowerCase();
    const matched = params.profile.skills.filter((s) => haystack.includes(s.toLowerCase()));
    const score = Math.min(95, Math.max(45, 50 + matched.length * 8));

    return {
      id: job.id,
      title: job.title,
      company: job.company,
      location: job.location,
      url: job.url,
      matchScore: score,
      matchedSkills: matched.slice(0, 5),
      missingSkills: [],
      reason:
        matched.length > 0
          ? `Matches your skills in ${matched.slice(0, 4).join(", ")}.`
          : "Aligned with your overall technical profile and target roles.",
    };
  });

  return { rankedJobs: fallbackCards, usage: null };
}
