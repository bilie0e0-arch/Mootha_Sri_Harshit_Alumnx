/**
 * What this file does:
 * Wraps the official Google GenAI SDK in clean, easy-to-read helpers for:
 *   1. Generating plain text replies
 *   2. Generating validated JSON outputs (with Zod)
 *   3. Reading uploaded PDF files directly
 * Every helper measures latency and extracts exact token + USD cost metadata.
 */

import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { calculateTokenCostUsd } from "@/lib/pricing";
import type { PipelineStage, StageUsageRecord } from "@/types";

let cachedClient: GoogleGenAI | null = null;

export function getGeminiModelName(): string {
  return process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
}

function getFallbackModelName(primary: string): string {
  return primary === "gemini-3.1-flash-lite" ? "gemini-3.5-flash-lite" : "gemini-3.1-flash-lite";
}

function isRetryableGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("fetch failed") ||
    msg.includes("timeout") ||
    err instanceof SyntaxError
  );
}

const GEMINI_CALL_TIMEOUT_MS = 8_000;

/**
 * Safely extracts and parses JSON even if the model wraps it in markdown fences
 * or leaves trailing commas.
 */
function safeParseModelJson(rawText: string): unknown {
  let cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  // Strip trailing commas before } or ]
  cleaned = cleaned.replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(cleaned);
}

/**
 * Retries transient Gemini 503/429/timeout/JSON spikes across 3 Flash-Lite endpoints
 * (8s max per attempt), staying safely inside Vercel's 60s execution limit.
 */
async function withGeminiRetry<T>(
  primaryModel: string,
  fn: (modelToUse: string) => Promise<T>
): Promise<{ result: T; usedModel: string }> {
  const secondary = getFallbackModelName(primaryModel);
  const attempts = [
    { model: primaryModel, delayMs: 0 },
    { model: secondary, delayMs: 600 },
    { model: "gemini-flash-lite-latest", delayMs: 1200 },
  ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        fn(attempt.model),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Gemini request timeout (10s)")),
            GEMINI_CALL_TIMEOUT_MS
          );
        }),
      ]);
      return { result, usedModel: attempt.model };
    } catch (err) {
      lastErr = err;
      if (!isRetryableGeminiError(err)) {
        throw err;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastErr;
}

function getGeminiClient(): GoogleGenAI {
  if (cachedClient) return cachedClient;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY environment variable.");
  }

  cachedClient = new GoogleGenAI({ apiKey });
  return cachedClient;
}

/**
 * Pulls exact input, output, thinking, and cached token counts from Gemini's
 * response (when exposed by the model) for accurate estimated USD cost accounting.
 */
function buildUsageRecord(
  stage: PipelineStage,
  model: string,
  latencyMs: number,
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
  }
): StageUsageRecord {
  const inputTokens = usageMetadata?.promptTokenCount ?? 0;
  const cachedTokens = usageMetadata?.cachedContentTokenCount ?? 0;
  const outputTokens =
    (usageMetadata?.candidatesTokenCount ?? 0) + (usageMetadata?.thoughtsTokenCount ?? 0);
  const costUsd = calculateTokenCostUsd(model, inputTokens, outputTokens, cachedTokens);

  return {
    stage,
    model,
    inputTokens,
    outputTokens,
    costUsd,
    latencyMs,
  };
}

/**
 * Calls Gemini for a regular text response (used for grounded WhatsApp replies).
 */
export async function callGeminiText(params: {
  stage: PipelineStage;
  systemInstruction: string;
  prompt: string;
  temperature?: number;
}): Promise<{ text: string; usage: StageUsageRecord }> {
  const model = getGeminiModelName();
  const ai = getGeminiClient();
  const startedAt = Date.now();

  const { result: response, usedModel } = await withGeminiRetry(model, (m) =>
    ai.models.generateContent({
      model: m,
      contents: params.prompt,
      config: {
        systemInstruction: params.systemInstruction,
        temperature: params.temperature ?? 0.2,
      },
    })
  );

  const latencyMs = Date.now() - startedAt;
  const text = (response.text ?? "").trim();
  const usage = buildUsageRecord(params.stage, usedModel, latencyMs, response.usageMetadata);

  return { text, usage };
}

/**
 * Calls Gemini expecting a JSON object and safely validates it with Zod.
 * If the model wraps JSON in markdown fences, we strip them cleanly before parsing.
 */
export async function callGeminiJson<T>(params: {
  stage: PipelineStage;
  systemInstruction: string;
  prompt: string;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  temperature?: number;
}): Promise<{ data: T; usage: StageUsageRecord }> {
  const model = getGeminiModelName();
  const ai = getGeminiClient();
  const startedAt = Date.now();

  let extraPromptTokens = 0;
  let extraOutputTokens = 0;

  const { result: parsedOut, usedModel } = await withGeminiRetry(model, async (m) => {
    const response = await ai.models.generateContent({
      model: m,
      contents: params.prompt,
      config: {
        systemInstruction: params.systemInstruction,
        temperature: params.temperature ?? 0.1,
        responseMimeType: "application/json",
      },
    });
    const meta = response.usageMetadata as
      | { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
      | undefined;

    try {
      const parsed = safeParseModelJson(response.text ?? "{}");
      const validated = params.schema.parse(parsed);
      return { validated, usageMetadata: meta };
    } catch (err) {
      // Count tokens consumed on retried JSON attempts so cost tracking stays honest
      extraPromptTokens += meta?.promptTokenCount ?? 0;
      extraOutputTokens +=
        (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0);
      throw err;
    }
  });

  const latencyMs = Date.now() - startedAt;
  const usage = buildUsageRecord(params.stage, usedModel, latencyMs, {
    promptTokenCount: (parsedOut.usageMetadata?.promptTokenCount ?? 0) + extraPromptTokens,
    candidatesTokenCount:
      (parsedOut.usageMetadata?.candidatesTokenCount ?? 0) + extraOutputTokens,
    thoughtsTokenCount: parsedOut.usageMetadata?.thoughtsTokenCount ?? 0,
  });

  return { data: parsedOut.validated, usage };
}

/**
 * Sends a PDF file directly to Gemini as base64 inline data and validates
 * the extracted JSON output. This avoids PDF parser worker crashes on Vercel.
 */
export async function callGeminiPdfJson<T>(params: {
  stage: PipelineStage;
  systemInstruction: string;
  prompt: string;
  pdfBuffer: Buffer;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
}): Promise<{ data: T; usage: StageUsageRecord }> {
  const model = getGeminiModelName();
  const ai = getGeminiClient();
  const startedAt = Date.now();

  const { result: parsedOut, usedModel } = await withGeminiRetry(model, async (m) => {
    const response = await ai.models.generateContent({
      model: m,
      contents: [
        {
          inlineData: {
            mimeType: "application/pdf",
            data: params.pdfBuffer.toString("base64"),
          },
        },
        { text: params.prompt },
      ],
      config: {
        systemInstruction: params.systemInstruction,
        temperature: 0.1,
        responseMimeType: "application/json",
      },
    });
    const parsed = safeParseModelJson(response.text ?? "{}");
    const validated = params.schema.parse(parsed);
    return { validated, usageMetadata: response.usageMetadata };
  });

  const latencyMs = Date.now() - startedAt;
  const usage = buildUsageRecord(params.stage, usedModel, latencyMs, parsedOut.usageMetadata);

  return { data: parsedOut.validated, usage };
}
