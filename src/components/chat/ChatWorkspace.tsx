"use client";

/**
 * Main white, black, and orange chat workspace coordinating:
 *   - Session verification and automatic admin routing to /analytics
 *   - Private conversation loading and instant optimistic delete
 *   - Live SSE chat streaming and in-memory PDF/DOCX resume uploads
 *   - Role-aware telemetry visibility (hidden from standard users)
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, BarChart3 } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { ChatEmptyState } from "@/components/chat/ChatEmptyState";
import { ChatSidebar } from "@/components/chat/ChatSidebar";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { streamChatRequest } from "@/lib/chatStreamClient";
import type {
  AuthUser,
  ChatMessageRecord,
  ConversationRecord,
  SentimentValue,
} from "@/types";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export function ChatWorkspace() {
  const router = useRouter();
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [activeConversation, setActiveConversation] =
    useState<ConversationRecord | null>(null);
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [inputText, setInputText] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isStreamingText, setIsStreamingText] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState("Thinking...");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [mobileShowSidebar, setMobileShowSidebar] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  /** Restores keyboard focus to the chat input after UI state updates. */
  const focusChatInput = useCallback(() => {
    if (typeof window !== "undefined") {
      window.requestAnimationFrame(() => chatInputRef.current?.focus());
    }
  }, []);

  /** Checks whether an admin user loaded "/" without opting into "?view=chat". */
  const shouldRedirectAdmin = useCallback((user: AuthUser) => {
    if (user.role !== "admin" || typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("view") !== "chat";
  }, []);

  /** Fetches the current user's private conversation summaries. */
  const loadConversationsList = useCallback(async () => {
    const res = await fetch("/api/conversations", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { conversations: ConversationRecord[] };
    setConversations(data.conversations ?? []);
  }, []);

  /** Loads all messages for a selected conversation and refocuses the input. */
  const loadSingleConversation = useCallback(
    async (convId: string) => {
      setErrorBanner(null);
      const res = await fetch(`/api/conversations?conversationId=${encodeURIComponent(convId)}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        conversation: ConversationRecord;
        messages: ChatMessageRecord[];
      };
      setActiveConversation(data.conversation);
      setMessages(data.messages ?? []);
      setMobileShowSidebar(false);
      focusChatInput();
    },
    [focusChatInput]
  );

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { user: AuthUser | null }) => {
        if (data.user) {
          if (shouldRedirectAdmin(data.user)) {
            router.replace("/analytics");
            return;
          }
          setAuthUser(data.user);
          loadConversationsList();
        }
        setAuthChecking(false);
      })
      .catch(() => setAuthChecking(false));
  }, [loadConversationsList, router, shouldRedirectAdmin]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  /** Handles post-login state: admins always land on /analytics first. */
  const handleAuthenticated = (user: AuthUser) => {
    if (user.role === "admin") {
      router.replace("/analytics");
      return;
    }
    setAuthUser(user);
    setActiveConversation(null);
    setMessages([]);
    setErrorBanner(null);
    loadConversationsList();
    focusChatInput();
  };

  /** Signs out and resets any sticky ?view=chat parameter. */
  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthUser(null);
    setConversations([]);
    setActiveConversation(null);
    setMessages([]);
    router.replace("/");
  };

  /** Starts a fresh conversation and keeps focus in the message box. */
  const handleNewChat = () => {
    setActiveConversation(null);
    setMessages([]);
    setErrorBanner(null);
    setMobileShowSidebar(false);
    focusChatInput();
  };

  /** Removes a conversation optimistically in the UI and restores on server error. */
  const handleDeleteConversation = async (convId: string) => {
    const prevConversations = conversations;
    const prevActive = activeConversation;
    const prevMessages = messages;

    setErrorBanner(null);
    setConversations((prev) => prev.filter((c) => c.id !== convId));
    if (activeConversation?.id === convId) {
      setActiveConversation(null);
      setMessages([]);
      focusChatInput();
    }

    try {
      const res = await fetch(
        `/api/conversations?conversationId=${encodeURIComponent(convId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error("Could not delete conversation.");
    } catch {
      setConversations(prevConversations);
      setActiveConversation(prevActive);
      setMessages(prevMessages);
      setErrorBanner("Failed to delete chat. Please try again.");
    }
  };

  /** Sends a text query, streams assistant tokens live, and saves the exchange. */
  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? inputText).trim();
    if (!text || !authUser || isSending) return;

    setErrorBanner(null);
    if (!textOverride) setInputText("");

    const optimisticUserMsg: ChatMessageRecord = {
      id: `temp-${Date.now()}`,
      conversation_id: activeConversation?.id ?? "pending",
      role: "user",
      content: text,
      message_type: "text",
      metadata: {},
      question_category: null,
      intent: null,
      human_feedback: null,
      ai_sentiment: null,
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setLoadingLabel("Thinking...");
    setIsSending(true);

    const streamAssistantId = `temp-stream-${Date.now()}`;
    let hasStreamBubble = false;

    const upsertStreamBubble = (nextText: string, append: boolean) => {
      if (!hasStreamBubble) {
        hasStreamBubble = true;
        setIsStreamingText(true);
        setMessages((prev) => [
          ...prev,
          {
            id: streamAssistantId,
            conversation_id: activeConversation?.id ?? "pending",
            role: "assistant",
            content: nextText,
            message_type: "text",
            metadata: {},
            question_category: null,
            intent: null,
            human_feedback: null,
            ai_sentiment: null,
            created_at: new Date().toISOString(),
          },
        ]);
        return;
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamAssistantId
            ? { ...m, content: append ? m.content + nextText : nextText }
            : m
        )
      );
    };

    try {
      await streamChatRequest({
        conversationId: activeConversation?.id,
        message: text,
        callbacks: {
          onStatus: (statusText) => setLoadingLabel(statusText),
          onDelta: (deltaText) => upsertStreamBubble(deltaText, true),
          onReplace: (fullText) => upsertStreamBubble(fullText, false),
          onDone: (donePayload) => {
            setActiveConversation(donePayload.conversation);
            setMessages((prev) => [
              ...prev.filter(
                (m) => m.id !== optimisticUserMsg.id && m.id !== streamAssistantId
              ),
              donePayload.userMessage,
              donePayload.assistantMessage,
            ]);
            loadConversationsList();
          },
        },
      });
    } catch (err) {
      setMessages((prev) =>
        prev.filter((m) => m.id !== optimisticUserMsg.id && m.id !== streamAssistantId)
      );
      setErrorBanner(err instanceof Error ? err.message : "Could not send message.");
    } finally {
      setIsSending(false);
      setIsStreamingText(false);
      focusChatInput();
    }
  };

  /** Validates and uploads a PDF/DOCX resume for in-memory matching via MCP. */
  const handleResumeUpload = async (file: File) => {
    if (!authUser || isSending) return;
    setErrorBanner(null);

    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".pdf") && !lower.endsWith(".docx")) {
      setErrorBanner("Please upload a .pdf or .docx resume file.");
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorBanner("Resume exceeds 4 MB limit. Please upload a smaller PDF or Word file.");
      return;
    }

    const optimisticUploadMsg: ChatMessageRecord = {
      id: `temp-file-${Date.now()}`,
      conversation_id: activeConversation?.id ?? "pending",
      role: "user",
      content: `Uploaded resume: ${file.name}`,
      message_type: "resume_upload",
      metadata: { fileName: file.name, fileSizeBytes: file.size },
      question_category: "Job Opportunities",
      intent: "resume_upload",
      human_feedback: null,
      ai_sentiment: null,
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticUploadMsg]);
    setLoadingLabel("Reading resume & matching Alumnx Jobs...");
    setIsSending(true);

    try {
      const formData = new FormData();
      if (activeConversation?.id) {
        formData.append("conversationId", activeConversation.id);
      }
      formData.append("file", file);

      const res = await fetch("/api/resume", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to process resume.");
      }

      setActiveConversation(data.conversation);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUploadMsg.id),
        data.userMessage,
        data.assistantMessage,
      ]);
      loadConversationsList();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUploadMsg.id));
      setErrorBanner(err instanceof Error ? err.message : "Resume upload failed.");
    } finally {
      setIsSending(false);
      setIsStreamingText(false);
      focusChatInput();
    }
  };

  /** Records the user's Happy / Neutral / Not happy click on a reply. */
  const handleFeedback = async (messageId: string, feedback: SentimentValue) => {
    if (!activeConversation || !authUser) return;

    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, human_feedback: feedback } : m))
    );

    try {
      await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConversation.id,
          messageId,
          feedback,
        }),
      });
      loadConversationsList();
    } catch {
      // Ignore silently so feedback clicks never disrupt reading
    }
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white text-sm text-zinc-500">
        Loading workspace...
      </div>
    );
  }

  if (!authUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const isAdmin = authUser.role === "admin";
  const convTotalTokens =
    (activeConversation?.total_input_tokens ?? 0) +
    (activeConversation?.total_output_tokens ?? 0);
  const convCost = Number(activeConversation?.total_cost_usd ?? 0);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white">
      <div className={`${mobileShowSidebar ? "flex w-full" : "hidden md:flex"}`}>
        <ChatSidebar
          user={authUser}
          conversations={conversations}
          activeConversationId={activeConversation?.id ?? null}
          onSelectConversation={(id) => loadSingleConversation(id)}
          onDeleteConversation={handleDeleteConversation}
          onNewChat={handleNewChat}
          onLogout={handleLogout}
        />
      </div>

      <section
        className={`flex flex-1 flex-col bg-white ${
          mobileShowSidebar ? "hidden md:flex" : "flex"
        }`}
      >
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-orange-200/60 bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileShowSidebar(true)}
              className="rounded-lg p-1.5 text-zinc-700 hover:bg-orange-50 hover:text-orange-700 md:hidden"
              title="Back to chats"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-zinc-950">
                {activeConversation?.title || "New Conversation"}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAdmin && activeConversation && (
              <div className="hidden rounded-full border border-orange-200 bg-orange-50 px-3 py-1 font-mono text-[11px] font-medium text-orange-800 sm:block">
                {convTotalTokens.toLocaleString()} tok &middot; ${convCost.toFixed(5)}
              </div>
            )}
            {isAdmin && (
              <Link
                href="/analytics"
                className="inline-flex items-center gap-1 rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-1.5 text-xs font-medium text-zinc-950 hover:bg-orange-100 md:hidden"
              >
                <BarChart3 className="h-3.5 w-3.5 text-orange-600" />
                Analytics
              </Link>
            )}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto bg-gradient-to-b from-white via-orange-50/15 to-white px-4 py-6 sm:px-8">
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.length === 0 && (
              <ChatEmptyState userName={authUser.name} onSelectPrompt={sendMessage} />
            )}

            {messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                message={msg}
                isAdmin={isAdmin}
                onFeedback={handleFeedback}
              />
            ))}

            {isSending && !isStreamingText && (
              <div className="flex justify-start">
                <div className="flex items-center gap-2 rounded-2xl border border-orange-200/80 bg-white px-4 py-3 text-xs text-zinc-600 shadow-2xs">
                  <span className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-orange-500 [animation-delay:-0.2s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-orange-500 [animation-delay:-0.1s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-orange-500" />
                  </span>
                  <span>{loadingLabel}</span>
                </div>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {errorBanner && (
          <div className="border-t border-orange-200 bg-orange-50 px-4 py-2 text-center text-xs font-medium text-zinc-950">
            {errorBanner}
          </div>
        )}

        <ChatComposer
          inputText={inputText}
          isSending={isSending}
          chatInputRef={chatInputRef}
          fileInputRef={fileInputRef}
          onInputChange={setInputText}
          onSend={() => sendMessage()}
          onFileSelected={handleResumeUpload}
        />
      </section>
    </div>
  );
}
