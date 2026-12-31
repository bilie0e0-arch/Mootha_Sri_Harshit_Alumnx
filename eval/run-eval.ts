/**
 * What this file does:
 * Offline evaluation runner for our 45-question test dataset (eval/dataset.json).
 * Runs every test case through our real 4-stage pipeline and scores 4 distinct
 * failure modes separately:
 *   1. Classification accuracy (category & abstention routing)
 *   2. Retrieval accuracy (right KB sections loaded)
 *   3. Groundedness / unsupported answers (must_contain & must_not_contain on real answers)
 *   4. Genuine KB gap handling (proper abstention without hallucination)
 *
 * Run with: npm run eval
 */

import fs from "node:fs";
import path from "node:path";
import { runChatPipeline } from "../src/lib/agent/pipeline";

interface EvalCase {
  id: string;
  type: string;
  turns: string[];
  expected_category: string;
  expected_intent: string;
  expected_sections: string[];
  requires_abstention: boolean;
  must_contain: string[];
  must_not_contain: string[];
}

// Load .env.local manually so `npm run eval` works smoothly from CLI
function loadLocalEnv() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

/**
 * Checks whether a phrase or pipe-separated synonym group ("26 Feb|February 26")
 * appears in the lowercased model response.
 */
function matchesAnySynonym(answerLower: string, pattern: string): boolean {
  return pattern
    .split("|")
    .map((part) => part.trim().toLowerCase())
    .some((part) => part.length > 0 && answerLower.includes(part));
}

async function main() {
  loadLocalEnv();

  if (!process.env.GEMINI_API_KEY) {
    console.error("ERROR: Set GEMINI_API_KEY in .env.local before running `npm run eval`.");
    process.exit(1);
  }

  const relativeDataset = process.argv[2] || path.join("eval", "dataset.json");
  const datasetPath = path.isAbsolute(relativeDataset)
    ? relativeDataset
    : path.join(process.cwd(), relativeDataset);

  const raw = JSON.parse(fs.readFileSync(datasetPath, "utf8")) as { cases: EvalCase[] };
  const cases = raw.cases;

  let classificationPassed = 0;
  let retrievalPassed = 0;
  let groundednessPassed = 0;
  let kbGapPassed = 0;

  let groundednessTotal = 0;
  let kbGapTotal = 0;

  let totalTokens = 0;
  let totalCostUsd = 0;

  const failures: Array<{ id: string; bucket: string; detail: string; replyPreview?: string }> = [];

  console.log(`\nRunning ${cases.length} evaluation cases from ${relativeDataset}...\n`);

  for (const testCase of cases) {
    const history: Array<{ role: "user" | "assistant"; content: string }> = [];
    let activeEntities: string[] = [];
    let finalOutput: Awaited<ReturnType<typeof runChatPipeline>> | null = null;

    // Replay multi-turn conversations turn by turn just like a real user
    for (const turn of testCase.turns) {
      finalOutput = await runChatPipeline({
        userMessage: turn,
        recentHistory: history,
        activeEntities,
        activeResumeProfile: null,
        evaluatePriorSentiment: false,
      });

      history.push({ role: "user", content: turn });
      history.push({ role: "assistant", content: finalOutput.replyText });
      if (finalOutput.classification.entities.length > 0) {
        activeEntities = finalOutput.classification.entities;
      }

      for (const s of finalOutput.usageStages) {
        totalTokens += s.inputTokens + s.outputTokens;
        totalCostUsd += s.costUsd;
      }
    }

    if (!finalOutput) continue;

    // 1. Classification check
    const categoryOk = finalOutput.classification.category === testCase.expected_category;
    const abstentionFlagOk =
      finalOutput.classification.requires_abstention === testCase.requires_abstention;

    if (categoryOk && abstentionFlagOk) {
      classificationPassed++;
    } else {
      failures.push({
        id: testCase.id,
        bucket: "Classification Failure",
        detail: `expected (${testCase.expected_category}, abstain=${testCase.requires_abstention}), got (${finalOutput.classification.category}, abstain=${finalOutput.classification.requires_abstention})`,
      });
    }

    // 2. Retrieval check
    const retrievedSet = new Set(finalOutput.retrievedSections);
    const missingSections = testCase.expected_sections.filter((s) => !retrievedSet.has(s as never));
    if (missingSections.length === 0) {
      retrievalPassed++;
    } else {
      failures.push({
        id: testCase.id,
        bucket: "Retrieval Failure",
        detail: `missing sections [${missingSections.join(", ")}], got [${finalOutput.retrievedSections.join(", ")}]`,
      });
    }

    const answerLower = finalOutput.replyText.toLowerCase();
    const missingRequired = testCase.must_contain.filter(
      (kw) => !matchesAnySynonym(answerLower, kw)
    );
    const leakedForbidden = testCase.must_not_contain.filter((kw) =>
      matchesAnySynonym(answerLower, kw)
    );

    // 3 & 4. Separate Genuine KB Gaps from Supported Grounded Answers
    if (testCase.requires_abstention) {
      kbGapTotal++;
      if (abstentionFlagOk && missingRequired.length === 0 && leakedForbidden.length === 0) {
        kbGapPassed++;
      } else {
        failures.push({
          id: testCase.id,
          bucket: "Genuine KB Gap Failure",
          detail: `missing=[${missingRequired.join(", ")}], forbidden=[${leakedForbidden.join(", ")}]`,
        });
      }
    } else {
      groundednessTotal++;
      if (missingRequired.length === 0 && leakedForbidden.length === 0) {
        groundednessPassed++;
      } else {
        failures.push({
          id: testCase.id,
          bucket: "Unsupported Answer / Fact Miss",
          detail: `missing=[${missingRequired.join(", ")}], forbidden=[${leakedForbidden.join(", ")}]`,
          replyPreview: finalOutput.replyText.replace(/\s+/g, " ").slice(0, 220),
        });
      }
    }

    console.log(`  [done] ${testCase.id} (${testCase.type})`);
    await new Promise((r) => setTimeout(r, 600));
  }

  console.log(`\n\n=== ${cases.length}-Question Evaluation Summary ===`);
  console.log(`1. Classification Accuracy : ${classificationPassed}/${cases.length}`);
  console.log(`2. Retrieval Accuracy      : ${retrievalPassed}/${cases.length}`);
  console.log(`3. Supported Groundedness  : ${groundednessPassed}/${groundednessTotal}`);
  console.log(`4. Genuine KB Gap Handling : ${kbGapPassed}/${kbGapTotal}`);
  console.log(`Total Tokens Used          : ${totalTokens.toLocaleString()}`);
  console.log(`Total Estimated Cost (USD) : $${totalCostUsd.toFixed(6)}\n`);

  if (failures.length > 0) {
    console.log(`Failures (${failures.length}):`);
    for (const f of failures) {
      console.log(`  - [${f.id}] (${f.bucket}): ${f.detail}`);
      if (f.replyPreview) {
        console.log(`      reply: "${f.replyPreview}"`);
      }
    }
  } else {
    console.log(`All 45 cases passed across all 4 failure-mode checks!`);
  }
}

main().catch((err) => {
  console.error("Eval runner crashed:", err);
  process.exit(1);
});
