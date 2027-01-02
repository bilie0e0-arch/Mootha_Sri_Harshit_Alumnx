/**
 * Formats recent conversation turns for Stage 1 and Stage 3 prompts while preserving
 * both the start and closing follow-up question of long assistant replies.
 */

/** Trims a single message using head+tail preservation so closing questions are never lost. */
function trimWithHeadAndTail(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;

  const headLen = Math.floor(maxChars * 0.5);
  const tailLen = Math.max(200, maxChars - headLen - 10);
  return `${clean.slice(0, headLen).trimEnd()}\n[...]\n${clean.slice(-tailLen).trimStart()}`;
}

/** Formats recent history turns cleanly for LLM context windows. */
export function formatConversationHistory(
  recentHistory: Array<{ role: "user" | "assistant"; content: string }>,
  emptyFallback: string,
  maxCharsPerTurn = 1100
): string {
  if (recentHistory.length === 0) return emptyFallback;

  return recentHistory
    .map((m) => `${m.role.toUpperCase()}: ${trimWithHeadAndTail(m.content, maxCharsPerTurn)}`)
    .join("\n");
}
