/**
 * What this file does:
 * Stage 4 of our chat pipeline: the Grounding & Policy Validator.
 * Runs cleanly in TypeScript (0 extra LLM tokens) on every reply to catch:
 *   1. Placeholder text leaked from the Participant Guide screenshots ("12 weeks", "AI FDE Apprenticeship")
 *   2. Missing "no job guarantee" clarification when users ask about job guarantees
 *   3. Accidental made-up prices when abstaining on an unknown topic
 */

import { getAbstentionReply, getDummyBlocklist } from "@/lib/kb/loader";
import type { ClassificationResult } from "@/lib/agent/classifier";

export interface ValidationReport {
  finalText: string;
  passed: boolean;
  warnings: string[];
}

export function validateGroundedResponse(params: {
  draftText: string;
  classification: ClassificationResult;
}): ValidationReport {
  let text = params.draftText.trim();
  const warnings: string[] = [];

  // 1. If the question was flagged as a genuine KB gap, make sure we didn't hallucinate prices
  if (params.classification.requires_abstention) {
    const mentionsMoney = /₹\s*\d|\$\s*\d|\b\d+\s*(off|discount|refund|emi|per month)\b/i.test(text);
    const mentionsNotAvailable = /\b(not|unavailable|don't|do not|isn't|is not)\b/i.test(text);

    if (mentionsMoney || !mentionsNotAvailable) {
      warnings.push("Abstention safety override triggered: replaced ungrounded draft with official fallback.");
      text = getAbstentionReply();
    }
    return { finalText: text, passed: warnings.length === 0, warnings };
  }

  // 2. Check for dummy-screenshot text leakage unless we are explicitly correcting the user
  const dummyPhrases = getDummyBlocklist();
  const isCorrectingDummyTrap = params.classification.intent === "dummy_trap_correction";
  if (!isCorrectingDummyTrap) {
    for (const phrase of dummyPhrases) {
      if (text.toLowerCase().includes(phrase.toLowerCase())) {
        warnings.push(`Blocked dummy screenshot phrase: "${phrase}"`);
        text = text.replace(new RegExp(phrase, "gi"), "AI FDE Accelerator (6 weeks, starting 18 Jan 2027)");
      }
    }
  }

  // 3. Enforce explicit non-guarantee policy whenever user asks about job guarantees
  if (params.classification.intent === "job_guarantee") {
    const hasDisclaimer = /not guarantee a job|no job guarantee|do not guarantee/i.test(text);
    if (!hasDisclaimer) {
      warnings.push("Appended mandatory job-guarantee disclaimer.");
      text = `Alumnx AI Labs **does not guarantee a job**.\n\n${text}`;
    }
  }

  return {
    finalText: text,
    passed: warnings.length === 0,
    warnings,
  };
}
