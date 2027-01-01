/**
 * What this file does:
 * Client-side SSE helper that sends a chat message to POST /api/chat and invokes
 * clean callbacks for stage status updates, live streamed tokens, Stage 4
 * replacement events, and final persisted message records.
 */

import type { ChatMessageRecord, ConversationRecord } from "@/types";

export interface StreamChatCallbacks {
  onStatus: (statusText: string) => void;
  onDelta: (deltaText: string) => void;
  onReplace: (fullText: string) => void;
  onDone: (payload: {
    conversation: ConversationRecord;
    userMessage: ChatMessageRecord;
    assistantMessage: ChatMessageRecord;
  }) => void;
}

export async function streamChatRequest(params: {
  conversationId?: string;
  message: string;
  callbacks: StreamChatCallbacks;
}): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversationId: params.conversationId,
      message: params.message,
      stream: true,
    }),
  });

  const contentType = res.headers.get("content-type") || "";
  if (!res.ok || !contentType.includes("text/event-stream") || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || "Failed to send message.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let receivedDone = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      const line = frame.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;

      const event = JSON.parse(line.slice(6)) as {
        type: "status" | "delta" | "replace" | "done" | "error";
        text?: string;
        error?: string;
        conversation?: ConversationRecord;
        userMessage?: ChatMessageRecord;
        assistantMessage?: ChatMessageRecord;
      };

      if (event.type === "status" && event.text) {
        params.callbacks.onStatus(event.text);
      } else if (event.type === "delta" && event.text) {
        params.callbacks.onDelta(event.text);
      } else if (event.type === "replace" && typeof event.text === "string") {
        params.callbacks.onReplace(event.text);
      } else if (
        event.type === "done" &&
        event.conversation &&
        event.userMessage &&
        event.assistantMessage
      ) {
        receivedDone = true;
        params.callbacks.onDone({
          conversation: event.conversation,
          userMessage: event.userMessage,
          assistantMessage: event.assistantMessage,
        });
        return;
      } else if (event.type === "error") {
        throw new Error(event.error || "Failed to send message.");
      }
    }
  }

  if (!receivedDone) {
    throw new Error("Connection interrupted before completion. Please try again.");
  }
}
