/**
 * What this file does:
 * Stage 4 of our chat pipeline: Deterministic Output Validation & Policy Enforcement.
 * Runs cleanly in TypeScript (0 extra LLM tokens) before returning any reply:
 *   1. Validates abstention responses (blocks fabricated prices/claims)
 *   2. Blocks ungrounded dummy screenshot claims unless clarifying/negating them
 *   3. Enforces the mandatory "does not guarantee a job" policy on job-guarantee queries
 */

import { getAbstentionReply, getDummyBlocklist } from "@/lib/kb/loader";
import type { ClassificationResult } from "@/lib/agent/classifier";

export interface ValidationReport {
  finalText: string;
  passed: boolean;
  warnings: string[];
}

/** Checks an assistant draft against abstention boundaries, dummy traps, job disclaimers, and KB prices. */
export function validateGroundedResponse(params: {
  draftText: string;
  classification: ClassificationResult;
  kbContext?: string;
  userMessage?: string;
}): ValidationReport {
  let text = params.draftText.trim();
  const warnings: string[] = [];

  // 1. If the question was flagged as a genuine KB gap, block any hallucinated prices
  if (params.classification.requires_abstention) {
    const mentionsMoney = /₹\s*\d|\$\s*\d|\b\d+\s*(off|discount|refund|emi|per month)\b/i.test(text);
    const mentionsNotAvailable = /\b(not|unavailable|don't|do not|isn't|is not)\b/i.test(text);

    if (mentionsMoney || !mentionsNotAvailable) {
      warnings.push("Abstention policy enforcement triggered: replaced ungrounded draft with safe fallback.");
      text = getAbstentionReply(params.classification.intent === "out_of_domain");
    }
    return { finalText: text, passed: warnings.length === 0, warnings };
  }

  // 2. Block affirmative dummy screenshot claims (e.g. "AI FDE Apprenticeship", "12 weeks")
  const dummyPhrases = getDummyBlocklist();
  const isClarifying =
    params.classification.intent === "dummy_trap_correction" ||
    /\b(not|instead|actually|real program|placeholder)\b/i.test(text);

  if (!isClarifying) {
    for (const phrase of dummyPhrases) {
      if (text.toLowerCase().includes(phrase.toLowerCase())) {
        warnings.push(`Blocked affirmative dummy claim ("${phrase}"); returned canonical facts.`);
        text =
          "Alumnx AI Labs offers the **AI FDE Accelerator** (a live **6-week** program running **18 Jan to 26 Feb 2027**, Demo Day **27 Feb 2027**) and **Personalised AI Mentorship** for senior professionals. Contact **support@alumnx.com** or **+91 99490 14298** for full details.";
        break;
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

  // 4. Verify any rupee amounts mentioned in the draft actually exist in retrieved KB context
  //    (allows politely quoting back a wrong figure from the user's message only to negate it)
  if (params.kbContext) {
    const normalizedKb = params.kbContext.replace(/,/g, "");
    const normalizedUserMsg = (params.userMessage ?? "").replace(/,/g, "");
    const rupeeMatches = text.match(/₹\s*[\d,]+/g) ?? [];

    for (const rawAmount of rupeeMatches) {
      const digits = rawAmount.replace(/[₹,\s]/g, "");
      if (!digits) continue;
      const inKb = normalizedKb.includes(digits);
      const userMentionedAndNegated =
        normalizedUserMsg.includes(digits) &&
        /\b(not|isn't|is not|instead|rather|actually)\b/i.test(text);

      if (!inKb && !userMentionedAndNegated) {
        warnings.push(`Blocked unverified rupee amount ("${rawAmount}") not present in retrieved KB context.`);
        text = getAbstentionReply(params.classification.intent === "out_of_domain");
        return { finalText: text, passed: false, warnings };
      }
    }
  }

  return {
    finalText: text,
    passed: warnings.length === 0,
    warnings,
  };
}
