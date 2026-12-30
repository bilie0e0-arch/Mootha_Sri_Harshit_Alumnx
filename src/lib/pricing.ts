/**
 * What this file does:
 * Holds Gemini model pricing rates (USD per 1 million tokens) and provides
 * a simple helper to compute exact dollar costs from real token counts.
 */

interface ModelPriceRate {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

// Standard Gemini API pricing (USD per 1M tokens).
// Keeping rates in one small table makes updates trivial if we switch models.
const MODEL_RATES: Record<string, ModelPriceRate> = {
  "gemini-3.1-flash-lite": {
    inputPerMillionUsd: 0.25,
    outputPerMillionUsd: 1.50,
  },
  "gemini-3.5-flash-lite": {
    inputPerMillionUsd: 0.30,
    outputPerMillionUsd: 2.50,
  },
  "gemini-3-flash-preview": {
    inputPerMillionUsd: 0.50,
    outputPerMillionUsd: 3.00,
  },
  "gemini-3.5-flash": {
    inputPerMillionUsd: 1.50,
    outputPerMillionUsd: 9.00,
  },
  "gemini-3.8-flash": {
    inputPerMillionUsd: 1.50,
    outputPerMillionUsd: 9.00,
  },
};

const DEFAULT_RATE = MODEL_RATES["gemini-3.1-flash-lite"];

/**
 * Computes estimated USD cost rounded to 6 decimal places using the actual
 * token counts returned by Gemini's usageMetadata.
 */
export function calculateTokenCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  const rate = MODEL_RATES[model] ?? DEFAULT_RATE;
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * rate.inputPerMillionUsd;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * rate.outputPerMillionUsd;
  return Number((inputCost + outputCost).toFixed(6));
}
