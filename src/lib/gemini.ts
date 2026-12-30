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
  return process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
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
 * Pulls exact input/output token counts from Gemini's response and turns them
 * into a standardized StageUsageRecord for our Supabase cost ledger.
 */
function buildUsageRecord(
  stage: PipelineStage,
  model: string,
  latencyMs: number,
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  }
): StageUsageRecord {
  const inputTokens = usageMetadata?.promptTokenCount ?? 0;
  const outputTokens = usageMetadata?.candidatesTokenCount ?? 0;
  const costUsd = calculateTokenCostUsd(model, inputTokens, outputTokens);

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

  const response = await ai.models.generateContent({
    model,
    contents: params.prompt,
    config: {
      systemInstruction: params.systemInstruction,
      temperature: params.temperature ?? 0.2,
    },
  });

  const latencyMs = Date.now() - startedAt;
  const text = (response.text ?? "").trim();
  const usage = buildUsageRecord(params.stage, model, latencyMs, response.usageMetadata);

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

  const response = await ai.models.generateContent({
    model,
    contents: params.prompt,
    config: {
      systemInstruction: params.systemInstruction,
      temperature: params.temperature ?? 0.1,
      responseMimeType: "application/json",
    },
  });

  const latencyMs = Date.now() - startedAt;
  const rawText = (response.text ?? "{}").trim();

  // Strip accidental ```json ... ``` wrappers just in case
  const cleanJsonText = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const parsed = JSON.parse(cleanJsonText);
  const data = params.schema.parse(parsed);
  const usage = buildUsageRecord(params.stage, model, latencyMs, response.usageMetadata);

  return { data, usage };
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

  const response = await ai.models.generateContent({
    model,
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

  const latencyMs = Date.now() - startedAt;
  const rawText = (response.text ?? "{}").trim();
  const cleanJsonText = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const parsed = JSON.parse(cleanJsonText);
  const data = params.schema.parse(parsed);
  const usage = buildUsageRecord(params.stage, model, latencyMs, response.usageMetadata);

  return { data, usage };
}
