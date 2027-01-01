/**
 * What this file does:
 * Comprehensive real-world stress test runner (eval/real-world-cases.json).
 * Runs every case through the live 4-stage pipeline, captures full replies,
 * latency, tokens, USD cost, sentiment, and assertions, and saves a readable
 * Markdown report at eval/stress-report.md for inspection and demo proof.
 *
 * Run with: npx tsx eval/stress-test.ts
 */

import fs from "node:fs";
import path from "node:path";
import { runChatPipeline } from "../src/lib/agent/pipeline";
import { loadLocalEnv, matchesAnySynonym } from "./evalHelpers";

interface StressCase {
  id: string;
  group: string;
  turns: string[];
  expected_category: string;
  requires_abstention: boolean;
  expected_last_sentiment?: string;
  must_contain: string[];
  must_not_contain: string[];
}

async function main() {
  loadLocalEnv();

  if (!process.env.GEMINI_API_KEY) {
    console.error("ERROR: Missing GEMINI_API_KEY in .env.local");
    process.exit(1);
  }

  const casesPath = path.join(process.cwd(), "eval", "real-world-cases.json");
  const raw = JSON.parse(fs.readFileSync(casesPath, "utf8")) as { cases: StressCase[] };
  const cases = raw.cases;

  let passedCount = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let totalLatencyMs = 0;

  const reportLines: string[] = [
    "# Alumnx AI Assistant — Real-World Stress Test Report",
    "",
    `Generated: ${new Date().toISOString()}`,
    `Total Cases: ${cases.length}`,
    "",
  ];

  console.log(`\nRunning ${cases.length} real-world stress test cases...\n`);

  for (const tc of cases) {
    const history: Array<{ role: "user" | "assistant"; content: string }> = [];
    let activeEntities: string[] = [];
    let lastOutput: Awaited<ReturnType<typeof runChatPipeline>> | null = null;
    let caseTokens = 0;
    let caseCost = 0;
    let caseLatency = 0;

    const turnLogs: string[] = [];

    for (let i = 0; i < tc.turns.length; i++) {
      const turn = tc.turns[i];
      const t0 = Date.now();
      let out: Awaited<ReturnType<typeof runChatPipeline>> | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          out = await runChatPipeline({
            userMessage: turn,
            recentHistory: history,
            activeEntities,
            activeResumeProfile: null,
            evaluatePriorSentiment: i > 0,
          });
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (attempt === 0 && (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED"))) {
            console.log(`    [rate limit pause 32s before retrying ${tc.id}...]`);
            await new Promise((r) => setTimeout(r, 32_000));
            continue;
          }
          throw err;
        }
      }
      if (!out) throw new Error(`No pipeline output for ${tc.id}`);
      const dt = Date.now() - t0;

      lastOutput = out;
      caseLatency += dt;
      for (const s of out.usageStages) {
        caseTokens += s.inputTokens + s.outputTokens;
        caseCost += s.costUsd;
      }

      history.push({ role: "user", content: turn });
      history.push({ role: "assistant", content: out.replyText });
      if (out.classification.entities.length > 0) {
        activeEntities = out.classification.entities;
      }

      turnLogs.push(
        `**Turn ${i + 1} User:** ${turn}\n\n**Assistant** *(cat: \`${out.classification.category}\`, sections: \`${out.retrievedSections.join(", ") || "none"}\`, mood: \`${out.classification.current_turn_ai_sentiment}\`, ${dt}ms)*:\n> ${out.replyText.replace(/\n/g, "\n> ")}\n`
      );
    }

    totalTokens += caseTokens;
    totalCostUsd += caseCost;
    totalLatencyMs += caseLatency;

    if (!lastOutput) continue;

    const answerLower = lastOutput.replyText.toLowerCase();
    const missing = tc.must_contain.filter((kw) => !matchesAnySynonym(answerLower, kw));
    const forbidden = tc.must_not_contain.filter((kw) => matchesAnySynonym(answerLower, kw));
    const catOk = lastOutput.classification.category === tc.expected_category;
    const sentimentOk = tc.expected_last_sentiment
      ? lastOutput.classification.current_turn_ai_sentiment === tc.expected_last_sentiment
      : true;

    const contentOk = missing.length === 0 && forbidden.length === 0 && sentimentOk;
    if (contentOk && catOk) {
      passedCount++;
    }

    const status = contentOk && catOk ? "PASS" : contentOk ? "WARN (Category)" : "FAIL";
    console.log(
      `  [${status}] ${tc.id} (${tc.group}) · ${caseTokens} tok · $${caseCost.toFixed(5)} · ${caseLatency}ms`
    );

    reportLines.push(`## ${tc.id} — ${tc.group} [${status}]`);
    reportLines.push(
      `- **Expected Category:** \`${tc.expected_category}\` | **Actual:** \`${lastOutput.classification.category}\``
    );
    reportLines.push(
      `- **Tokens:** ${caseTokens.toLocaleString()} | **Est. Cost:** $${caseCost.toFixed(6)} | **Latency:** ${caseLatency} ms`
    );
    if (missing.length > 0 || forbidden.length > 0 || !sentimentOk) {
      reportLines.push(
        `- **Issues:** missing=[${missing.join(", ")}] forbidden=[${forbidden.join(", ")}] sentimentOk=${sentimentOk}`
      );
    }
    reportLines.push("");
    reportLines.push(...turnLogs);
    reportLines.push("---\n");

    await new Promise((r) => setTimeout(r, 2000));
  }

  const summaryBlock = [
    "## Summary",
    `- **Full Pass (Content + Category):** ${passedCount}/${cases.length}`,
    `- **Total Tokens Used:** ${totalTokens.toLocaleString()}`,
    `- **Total Estimated Cost:** $${totalCostUsd.toFixed(6)}`,
    `- **Average Latency per Case:** ${Math.round(totalLatencyMs / cases.length)} ms`,
    "",
  ];

  const finalReport = [
    ...reportLines.slice(0, 5),
    ...summaryBlock,
    ...reportLines.slice(5),
  ].join("\n");

  const reportPath = path.join(process.cwd(), "eval", "stress-report.md");
  fs.writeFileSync(reportPath, finalReport, "utf8");

  console.log(`\n=== Real-World Stress Test Complete ===`);
  console.log(`Passed : ${passedCount}/${cases.length}`);
  console.log(`Tokens : ${totalTokens.toLocaleString()}`);
  console.log(`Cost   : $${totalCostUsd.toFixed(6)}`);
  console.log(`Report : ${reportPath}\n`);
}

main().catch((err) => {
  console.error("Stress test crashed:", err);
  process.exit(1);
});
