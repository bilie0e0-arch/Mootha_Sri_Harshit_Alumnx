"use client";

/**
 * What this file does:
 * Main WhatsApp-style interactive chat client coordinating:
 *   - Persistent visitor ID & cross-session conversation loading
 *   - Optimistic user message bubbles & typing indicator
 *   - PDF / Word (.docx) resume uploads (<= 4 MB)
 *   - Conversation-level token & USD cost display in the header
 *   - Inline Happy / Neutral / Not happy feedback persistence
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BarChart3, Paperclip, Send } from "lucide-react";
import { ChatSidebar } from "@/components/chat/ChatSidebar";
import { MessageBubble } from "@/components/chat/MessageBubble";
import type { ChatMessageRecord, ConversationRecord, SentimentValue } from "@/types";

const VISITOR_STORAGE_KEY = "alumnx_fde_visitor_id";
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const STARTER_PROMPTS = [
  "What programs does Alumnx AI Labs offer?",
  "What is the fee for AI FDE Accelerator with placement?",
  "Who founded Alumnx AI Labs?",
  "Can you review my resume and suggest matching jobs?",
];

function getOrCreateVisitorId(): string {
  const existing = window.localStorage.getItem(VISITOR_STORAGE_KEY);
  if (existing && existing.length >= 3) return existing;
  const fresh = `visitor-${crypto.randomUUID().slice(0, 8)}`;
  window.localStorage.setItem(VISITOR_STORAGE_KEY, fresh);
  return fresh;
}

export function WhatsAppWorkspace() {
  const [visitorId, setVisitorId] = useState<string>("");
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [activeConversation, setActiveConversation] = useState<ConversationRecord | null>(null);
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [inputText, setInputText] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [mobileShowSidebar, setMobileShowSidebar] = useState(false);
  const [todayLabel, setTodayLabel] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadConversationsList = useCallback(async (vId: string) => {
    const res = await fetch(`/api/conversations?visitorId=${encodeURIComponent(vId)}`);
    if (!res.ok) return;
    const data = (await res.json()) as { conversations: ConversationRecord[] };
    setConversations(data.conversations ?? []);
  }, []);

  const loadSingleConversation = useCallback(async (vId: string, convId: string) => {
    setErrorBanner(null);
    const res = await fetch(
      `/api/conversations?visitorId=${encodeURIComponent(vId)}&conversationId=${encodeURIComponent(convId)}`
    );
    if (!res.ok) return;
    const data = (await res.json()) as {
      conversation: ConversationRecord;
      messages: ChatMessageRecord[];
    };
    setActiveConversation(data.conversation);
    setMessages(data.messages ?? []);
    setMobileShowSidebar(false);
  }, []);

  useEffect(() => {
    setTodayLabel(
      new Date().toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    );
    const vId = getOrCreateVisitorId();
    setVisitorId(vId);
    loadConversationsList(vId);
  }, [loadConversationsList]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  const handleNewChat = () => {
    setActiveConversation(null);
    setMessages([]);
    setErrorBanner(null);
    setMobileShowSidebar(false);
  };

  const handleSwitchVisitor = (newId: string) => {
    window.localStorage.setItem(VISITOR_STORAGE_KEY, newId);
    setVisitorId(newId);
    setActiveConversation(null);
    setMessages([]);
    loadConversationsList(newId);
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? inputText).trim();
    if (!text || !visitorId || isSending) return;

    setErrorBanner(null);
    if (!textOverride) setInputText("");

    // Show user message immediately so the WhatsApp UI feels snappy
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
    setIsSending(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitorId,
          conversationId: activeConversation?.id,
          message: text,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to send message.");
      }

      setActiveConversation(data.conversation);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserMsg.id),
        data.userMessage,
        data.assistantMessage,
      ]);
      loadConversationsList(visitorId);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setErrorBanner(err instanceof Error ? err.message : "Could not send message.");
    } finally {
      setIsSending(false);
    }
  };

  const handleResumeUpload = async (file: File) => {
    if (!visitorId || isSending) return;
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
    setIsSending(true);

    try {
      const formData = new FormData();
      formData.append("visitorId", visitorId);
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
      loadConversationsList(visitorId);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUploadMsg.id));
      setErrorBanner(err instanceof Error ? err.message : "Resume upload failed.");
    } finally {
      setIsSending(false);
    }
  };

  const handleFeedback = async (messageId: string, feedback: SentimentValue) => {
    if (!activeConversation || !visitorId) return;

    // Optimistic UI update
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, human_feedback: feedback } : m))
    );

    try {
      await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitorId,
          conversationId: activeConversation.id,
          messageId,
          feedback,
        }),
      });
      loadConversationsList(visitorId);
    } catch {
      // Ignore quietly; server errors won't crash chat flow
    }
  };

  const convTotalTokens =
    (activeConversation?.total_input_tokens ?? 0) +
    (activeConversation?.total_output_tokens ?? 0);
  const convCost = Number(activeConversation?.total_cost_usd ?? 0);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#f0f2f5]">
      {/* Desktop sidebar + mobile drawer */}
      <div className={`${mobileShowSidebar ? "flex w-full" : "hidden md:flex"}`}>
        <ChatSidebar
          conversations={conversations}
          activeConversationId={activeConversation?.id ?? null}
          visitorId={visitorId}
          onSelectConversation={(id) => loadSingleConversation(visitorId, id)}
          onNewChat={handleNewChat}
          onSwitchVisitor={handleSwitchVisitor}
        />
      </div>

      {/* Main WhatsApp Chat Column */}
      <section
        className={`flex flex-1 flex-col ${mobileShowSidebar ? "hidden md:flex" : "flex"}`}
      >
        {/* Chat Header */}
        <header className="flex items-center justify-between bg-[#075e54] px-4 py-3 text-white shadow-sm">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileShowSidebar(true)}
              className="rounded p-1 hover:bg-white/10 md:hidden"
              title="Back to chats"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-200 font-bold text-[#075e54]">
              A
            </div>
            <div>
              <h1 className="text-sm font-semibold">Alumnx AI Labs Assistant</h1>
              <p className="text-[11px] text-emerald-100">
                {isSending ? "typing..." : "online"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Conversation-level token & cost pill */}
            {activeConversation && (
              <div className="hidden rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium sm:block">
                Chat total: {convTotalTokens.toLocaleString()} tok &middot; ${convCost.toFixed(5)}
              </div>
            )}
            <Link
              href="/analytics"
              className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/25 md:hidden"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Stats
            </Link>
          </div>
        </header>

        {/* Scrollable Chat History Canvas */}
        <div className="whatsapp-wallpaper flex-1 overflow-y-auto px-4 py-4 sm:px-8">
          <div className="mx-auto flex max-w-3xl flex-col gap-3">
            {todayLabel && (
              <div className="my-1 self-center rounded-md bg-white/90 px-3 py-1 text-[11px] font-medium text-gray-600 shadow-xs">
                {todayLabel}
              </div>
            )}

            {messages.length === 0 && (
              <div className="mx-auto my-6 max-w-md rounded-xl bg-white/95 p-5 text-center shadow-sm">
                <p className="text-sm font-semibold text-gray-900">
                  Welcome to Alumnx AI Labs Assistant
                </p>
                <p className="mt-1 text-xs text-gray-600">
                  Ask about our AI FDE Accelerator, curriculum, fees, or upload your PDF/Word
                  resume to match with live jobs.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {STARTER_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendMessage(q)}
                      className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 transition hover:bg-emerald-100"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <MessageBubble key={msg.id} message={msg} onFeedback={handleFeedback} />
            ))}

            {isSending && (
              <div className="flex justify-start">
                <div className="rounded-lg rounded-tl-none bg-white px-4 py-2.5 text-xs text-gray-500 shadow-sm">
                  Thinking...
                </div>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Inline Error Notice */}
        {errorBanner && (
          <div className="bg-rose-50 px-4 py-2 text-center text-xs font-medium text-rose-700">
            {errorBanner}
          </div>
        )}

        {/* Bottom Composer Bar */}
        <footer className="flex items-center gap-2 bg-[#f0f2f5] px-3 py-2.5 sm:px-5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="hidden"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              if (chosen) handleResumeUpload(chosen);
              e.target.value = "";
            }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            title="Upload PDF or Word (.docx) resume"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-gray-600 transition hover:bg-gray-200 disabled:opacity-50"
          >
            <Paperclip className="h-5 w-5" />
          </button>

          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
              }
            }}
            placeholder="Type a message or attach your resume (.pdf / .docx)..."
            disabled={isSending}
            className="h-10 flex-1 rounded-full bg-white px-4 text-sm text-gray-900 shadow-xs outline-none placeholder:text-gray-400 focus:ring-2 focus:ring-emerald-500"
          />

          <button
            type="button"
            onClick={() => sendMessage()}
            disabled={!inputText.trim() || isSending}
            title="Send message"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white transition hover:bg-[#008f72] disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </footer>
      </section>
    </div>
  );
}
