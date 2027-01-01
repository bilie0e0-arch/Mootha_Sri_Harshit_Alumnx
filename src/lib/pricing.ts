/**
 * What this file does:
 * Holds Gemini model pricing rates (USD per 1 million tokens) and provides
 * a simple helper to compute exact dollar costs from real token counts.
 */

export const PRICING_VERSION = "2026-12";

interface ModelPriceRate {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  cachedInputPerMillionUsd: number;
}

// Standard Gemini API pricing (USD per 1M tokens).
// Keeping rates in one small table makes updates trivial if we switch models.
const MODEL_RATES: Record<string, ModelPriceRate> = {
  "gemini-3.1-flash-lite": {
    inputPerMillionUsd: 0.25,
    outputPerMillionUsd: 1.50,
    cachedInputPerMillionUsd: 0.025,
  },
  "gemini-3.5-flash-lite": {
    inputPerMillionUsd: 0.30,
    outputPerMillionUsd: 2.50,
    cachedInputPerMillionUsd: 0.03,
  },
  "gemini-flash-lite-latest": {
    inputPerMillionUsd: 0.25,
    outputPerMillionUsd: 1.50,
    cachedInputPerMillionUsd: 0.025,
  },
  "gemini-3-flash-preview": {
    inputPerMillionUsd: 0.50,
    outputPerMillionUsd: 3.00,
    cachedInputPerMillionUsd: 0.05,
  },
  "gemini-3.5-flash": {
    inputPerMillionUsd: 1.50,
    outputPerMillionUsd: 9.00,
    cachedInputPerMillionUsd: 0.15,
  },
  "gemini-3.8-flash": {
    inputPerMillionUsd: 1.50,
    outputPerMillionUsd: 9.00,
    cachedInputPerMillionUsd: 0.15,
  },
};

const DEFAULT_RATE = MODEL_RATES["gemini-3.1-flash-lite"];

/**
 * Computes estimated USD cost (kept separate from actual billing) rounded to 6 decimals
 * using real token counts, including thinking and cached token counts when exposed.
 */
export function calculateTokenCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0
): number {
  const rate = MODEL_RATES[model] ?? DEFAULT_RATE;
  const nonCachedInput = Math.max(0, inputTokens - Math.max(0, cachedTokens));
  const inputCost = (nonCachedInput / 1_000_000) * rate.inputPerMillionUsd;
  const cachedCost = (Math.max(0, cachedTokens) / 1_000_000) * rate.cachedInputPerMillionUsd;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * rate.outputPerMillionUsd;
  return Number((inputCost + cachedCost + outputCost).toFixed(6));
}
