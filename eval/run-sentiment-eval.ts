/**
 * Offline Sentiment Evaluation runner (eval/sentiment-cases.json).
 * Computes Confusion Matrix, per-class Precision/Recall/F1, Macro-F1,
 * False Happy rate on neutral turns, False Not-Happy rate on calm queries,
 * and prior_turn_ai_sentiment multi-turn accuracy.
 *
 * Run with: npm run eval:sentiment
 */

import fs from "node:fs";
import path from "node:path";
import { classifyUserQuery } from "../src/lib/agent/classifier";
import type { SentimentValue } from "../src/types";
import { loadLocalEnv } from "./evalHelpers";

interface SentimentCase {
  id: string;
  group: "hard_neutral" | "happy" | "not_happy";
  user_message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  evaluate_prior_sentiment: boolean;
  expected_current: SentimentValue;
  expected_prior?: SentimentValue;
}

const LABELS: SentimentValue[] = ["happy", "neutral", "not_happy"];

function emptyMatrix(): Record<SentimentValue, Record<SentimentValue, number>> {
  return {
    happy: { happy: 0, neutral: 0, not_happy: 0 },
    neutral: { happy: 0, neutral: 0, not_happy: 0 },
    not_happy: { happy: 0, neutral: 0, not_happy: 0 },
  };
}

async function runCaseWithBackoff(tc: SentimentCase) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await classifyUserQuery({
        userMessage: tc.user_message,
        recentHistory: tc.history,
        activeEntities: ["AI FDE Accelerator"],
        hasActiveResume: false,
        evaluatePriorSentiment: tc.evaluate_prior_sentiment,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < 2 && (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED"))) {
        console.log(`  [rate limit cooldown 42s before retrying ${tc.id}...]`);
        await new Promise((r) => setTimeout(r, 42_000));
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Exhausted retries for ${tc.id}`);
}

async function main() {
  loadLocalEnv();
  if (!process.env.GEMINI_API_KEY) {
    console.error("ERROR: Set GEMINI_API_KEY in .env.local before running `npm run eval:sentiment`.");
    process.exit(1);
  }

  const datasetPath = path.join(process.cwd(), "eval", "sentiment-cases.json");
  const { cases } = JSON.parse(fs.readFileSync(datasetPath, "utf8")) as {
    cases: SentimentCase[];
  };

  const matrix = emptyMatrix();
  let currentPassed = 0;
  let priorPassed = 0;
  let priorTotal = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;

  const failures: Array<{ id: string; group: string; detail: string; msg: string }> = [];

  console.log(`\nRunning ${cases.length} sentiment evaluation cases...\n`);

  for (const tc of cases) {
    const { classification, usage } = await runCaseWithBackoff(tc);
    totalTokens += usage.inputTokens + usage.outputTokens;
    totalCostUsd += usage.costUsd;

    const predCurrent = classification.current_turn_ai_sentiment;
    matrix[tc.expected_current][predCurrent] += 1;

    if (predCurrent === tc.expected_current) {
      currentPassed++;
    } else {
      failures.push({
        id: tc.id,
        group: tc.group,
        detail: `current expected="${tc.expected_current}", got="${predCurrent}"`,
        msg: tc.user_message,
      });
    }

    if (tc.evaluate_prior_sentiment && tc.expected_prior) {
      priorTotal++;
      if (classification.prior_turn_ai_sentiment === tc.expected_prior) {
        priorPassed++;
      } else {
        failures.push({
          id: tc.id,
          group: tc.group,
          detail: `prior expected="${tc.expected_prior}", got="${classification.prior_turn_ai_sentiment}"`,
          msg: tc.user_message,
        });
      }
    }

    console.log(
      `  [done] ${tc.id} (${tc.group}) -> cur=${predCurrent}${tc.expected_prior ? `, prior=${classification.prior_turn_ai_sentiment}` : ""}`
    );
  }

  // Per-class Precision, Recall, F1 & Macro-F1
  let f1Sum = 0;
  console.log("\n=== Per-Class Metrics ===");
  for (const label of LABELS) {
    const tp = matrix[label][label];
    const fn = LABELS.filter((l) => l !== label).reduce((s, l) => s + matrix[label][l], 0);
    const fp = LABELS.filter((l) => l !== label).reduce((s, l) => s + matrix[l][label], 0);
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    f1Sum += f1;
    console.log(
      `  ${label.padEnd(10)} | P=${(precision * 100).toFixed(1)}% R=${(recall * 100).toFixed(1)}% F1=${(f1 * 100).toFixed(1)}% (tp=${tp}, fp=${fp}, fn=${fn})`
    );
  }

  const neutralTotal = LABELS.reduce((s, l) => s + matrix.neutral[l], 0);
  const falseHappyRate = neutralTotal > 0 ? (matrix.neutral.happy / neutralTotal) * 100 : 0;
  const falseNotHappyRate = neutralTotal > 0 ? (matrix.neutral.not_happy / neutralTotal) * 100 : 0;
  const macroF1 = (f1Sum / LABELS.length) * 100;

  console.log("\n=== Confusion Matrix (rows=expected, cols=predicted) ===");
  console.log("             happy   neutral   not_happy");
  for (const row of LABELS) {
    console.log(
      `  ${row.padEnd(10)} ${String(matrix[row].happy).padStart(5)}   ${String(matrix[row].neutral).padStart(7)}   ${String(matrix[row].not_happy).padStart(9)}`
    );
  }

  console.log("\n=== Sentiment Evaluation Summary ===");
  console.log(`Current-Turn Accuracy    : ${currentPassed}/${cases.length} (${((currentPassed / cases.length) * 100).toFixed(1)}%)`);
  console.log(`Prior-Turn Accuracy      : ${priorPassed}/${priorTotal} (${priorTotal > 0 ? ((priorPassed / priorTotal) * 100).toFixed(1) : "0"}%)`);
  console.log(`Macro-F1                 : ${macroF1.toFixed(1)}%`);
  console.log(`False Happy (on neutral) : ${matrix.neutral.happy}/${neutralTotal} (${falseHappyRate.toFixed(1)}%)`);
  console.log(`False Not-Happy (neutral): ${matrix.neutral.not_happy}/${neutralTotal} (${falseNotHappyRate.toFixed(1)}%)`);
  console.log(`Total Tokens Used        : ${totalTokens.toLocaleString()}`);
  console.log(`Total Estimated Cost USD : $${totalCostUsd.toFixed(6)}`);

  if (failures.length > 0) {
    console.log(`\nFailures (${failures.length}):`);
    for (const f of failures) {
      console.log(`  - [${f.id} | ${f.group}] ${f.detail} | "${f.msg}"`);
    }
  } else {
    console.log("\nAll sentiment checks passed with 0 failures!");
  }
}

main().catch((err) => {
  console.error("Sentiment eval crashed:", err);
  process.exit(1);
});
