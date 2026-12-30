/**
 * What this file does:
 * Extracts structured skills, experience, education, and search keywords from
 * uploaded PDF or Word (.docx) resumes:
 *   - PDFs are read directly by Gemini multimodal input (zero Vercel worker crashes)
 *   - DOCX files are parsed in memory with Mammoth, then structured by Gemini
 * Raw files are never stored permanently on disk.
 */

import mammoth from "mammoth";
import { z } from "zod";
import { callGeminiJson, callGeminiPdfJson } from "@/lib/gemini";
import type { ResumeProfile, StageUsageRecord } from "@/types";

export const MAX_RESUME_BYTES = 4 * 1024 * 1024; // 4 MB limit stays safely under Vercel's 4.5 MB cap

const ResumeProfileSchema = z.object({
  candidateSummary: z.string().min(1),
  skills: z.array(z.string()).default([]),
  experienceYears: z.number().nullable().default(null),
  targetRoles: z.array(z.string()).default([]),
  education: z.array(z.string()).default([]),
  searchKeywords: z.array(z.string()).default([]),
});

const EXTRACTION_SYSTEM_PROMPT = `You are a careful resume analyst.
Extract ONLY facts explicitly present in the candidate's resume. Never invent skills or degrees.
Return valid JSON matching:
{
  "candidateSummary": "2-sentence factual summary of experience and strengths",
  "skills": ["list of concrete technical & domain skills"],
  "experienceYears": number or null,
  "targetRoles": ["1 to 3 best-fit job titles like AI Engineer, Data Scientist, Full Stack Developer"],
  "education": ["degrees and institutions mentioned"],
  "searchKeywords": ["2 to 3 short 1-2 word job search phrases for Alumnx Jobs portal, e.g. 'AI Engineer', 'React', 'Python'"]
}`;

export async function parseResumeBuffer(params: {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{
  profile: ResumeProfile;
  resumeSearchText: string;
  usage: StageUsageRecord;
}> {
  if (params.buffer.byteLength > MAX_RESUME_BYTES) {
    throw new Error("Resume file exceeds 4 MB limit. Please upload a smaller PDF or Word (.docx) file.");
  }

  const lowerName = params.fileName.toLowerCase();
  const isLegacyDoc =
    params.mimeType === "application/msword" || lowerName.endsWith(".doc");
  if (isLegacyDoc) {
    throw new Error(
      "Legacy .doc format is not supported. Please save your resume as a .pdf or .docx file and upload again."
    );
  }

  const isPdf = params.mimeType === "application/pdf" || lowerName.endsWith(".pdf");
  const isDocx =
    params.mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lowerName.endsWith(".docx");

  if (!isPdf && !isDocx) {
    throw new Error("Unsupported file format. Please upload a .pdf or .docx resume.");
  }

  // Verify actual file magic-byte signatures so spoofed files are rejected early
  if (isPdf) {
    const header = params.buffer.subarray(0, 4).toString("ascii");
    if (header !== "%PDF") {
      throw new Error("Invalid PDF signature. Please upload a valid PDF resume.");
    }
  } else if (isDocx) {
    const isZipHeader =
      params.buffer.byteLength >= 2 && params.buffer[0] === 0x50 && params.buffer[1] === 0x4b;
    if (!isZipHeader) {
      throw new Error("Invalid Word (.docx) signature. Please upload a valid .docx resume.");
    }
  }

  if (isPdf) {
    const { data, usage } = await callGeminiPdfJson({
      stage: "resume_extraction",
      systemInstruction: EXTRACTION_SYSTEM_PROMPT,
      prompt: "Analyze this PDF resume and extract the structured candidate profile JSON.",
      pdfBuffer: params.buffer,
      schema: ResumeProfileSchema,
    });

    const profile: ResumeProfile = {
      candidateSummary: data.candidateSummary,
      skills: data.skills ?? [],
      experienceYears: data.experienceYears ?? null,
      targetRoles: data.targetRoles ?? [],
      education: data.education ?? [],
      searchKeywords: data.searchKeywords ?? [],
    };

    const resumeSearchText = [
      profile.candidateSummary,
      `Skills: ${profile.skills.join(", ")}`,
      `Target Roles: ${profile.targetRoles.join(", ")}`,
      `Education: ${profile.education.join(", ")}`,
    ].join("\n");

    return { profile, resumeSearchText, usage };
  }

  // Handle .docx cleanly in memory via Mammoth
  const extracted = await mammoth.extractRawText({ buffer: params.buffer });
  const rawText = (extracted.value ?? "").trim();

  if (rawText.length < 30) {
    throw new Error("Could not read text from this Word document. Please check that it isn't empty.");
  }

  const { data, usage } = await callGeminiJson({
    stage: "resume_extraction",
    systemInstruction: EXTRACTION_SYSTEM_PROMPT,
    prompt: `Analyze this resume text and extract the structured candidate profile JSON:\n\n${rawText.slice(0, 12000)}`,
    schema: ResumeProfileSchema,
  });

  const profile: ResumeProfile = {
    candidateSummary: data.candidateSummary,
    skills: data.skills ?? [],
    experienceYears: data.experienceYears ?? null,
    targetRoles: data.targetRoles ?? [],
    education: data.education ?? [],
    searchKeywords: data.searchKeywords ?? [],
  };

  return {
    profile,
    resumeSearchText: rawText.slice(0, 6000),
    usage,
  };
}
