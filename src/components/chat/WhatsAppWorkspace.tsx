"use client";

/**
 * What this file does:
 * Main WhatsApp-style interactive chat workspace coordinating:
 *   - Session authentication (shows AuthScreen until user signs in)
 *   - Private cross-session conversation loading from Supabase
 *   - Optimistic user message bubbles & typing indicator
 *   - PDF / Word (.docx) resume uploads (<= 4 MB)
 *   - Conversation-level token & USD cost display in the header
 *   - Inline Happy / Neutral / Not happy feedback persistence
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BarChart3, Paperclip, Send } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { ChatSidebar } from "@/components/chat/ChatSidebar";
import { MessageBubble } from "@/components/chat/MessageBubble";
import type { AuthUser, ChatMessageRecord, ConversationRecord, SentimentValue } from "@/types";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const STARTER_PROMPTS = [
  "What programs does Alumnx AI Labs offer?",
  "What is the fee for AI FDE Accelerator with placement?",
  "Who founded Alumnx AI Labs?",
  "Can you review my resume and suggest matching jobs?",
];

export function WhatsAppWorkspace() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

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

  const loadConversationsList = useCallback(async () => {
    const res = await fetch("/api/conversations");
    if (!res.ok) return;
    const data = (await res.json()) as { conversations: ConversationRecord[] };
    setConversations(data.conversations ?? []);
  }, []);

  const loadSingleConversation = useCallback(async (convId: string) => {
    setErrorBanner(null);
    const res = await fetch(`/api/conversations?conversationId=${encodeURIComponent(convId)}`);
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

    fetch("/api/auth/me")
      .then((res) => res.json())
      .then((data: { user: AuthUser | null }) => {
        if (data.user) {
          setAuthUser(data.user);
          loadConversationsList();
        }
      })
      .finally(() => setAuthChecking(false));
  }, [loadConversationsList]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  const handleAuthenticated = (user: AuthUser) => {
    setAuthUser(user);
    setActiveConversation(null);
    setMessages([]);
    setErrorBanner(null);
    loadConversationsList();
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthUser(null);
    setConversations([]);
    setActiveConversation(null);
    setMessages([]);
  };

  const handleNewChat = () => {
    setActiveConversation(null);
    setMessages([]);
    setErrorBanner(null);
    setMobileShowSidebar(false);
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      const res = await fetch(
        `/api/conversations?conversationId=${encodeURIComponent(convId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) return;
      if (activeConversation?.id === convId) {
        setActiveConversation(null);
        setMessages([]);
      }
      loadConversationsList();
    } catch {
      // Ignore silently
    }
  };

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
    setIsSending(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
      loadConversationsList();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setErrorBanner(err instanceof Error ? err.message : "Could not send message.");
    } finally {
      setIsSending(false);
    }
  };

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
    }
  };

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
      // Ignore quietly; server errors won't crash chat flow
    }
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f0f2f5] text-sm text-gray-500">
        Loading workspace...
      </div>
    );
  }

  if (!authUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const convTotalTokens =
    (activeConversation?.total_input_tokens ?? 0) +
    (activeConversation?.total_output_tokens ?? 0);
  const convCost = Number(activeConversation?.total_cost_usd ?? 0);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#f0f2f5]">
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
        className={`flex flex-1 flex-col ${mobileShowSidebar ? "hidden md:flex" : "flex"}`}
      >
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
            {activeConversation && (
              <div className="hidden rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium sm:block">
                Chat total: {convTotalTokens.toLocaleString()} tok &middot; ${convCost.toFixed(5)}
              </div>
            )}
            {authUser.role === "admin" && (
              <Link
                href="/analytics"
                className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/25 md:hidden"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Stats
              </Link>
            )}
          </div>
        </header>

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
                  Hi {authUser.name}, welcome to Alumnx AI Labs!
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
                <div className="flex items-center gap-1.5 rounded-lg rounded-tl-none bg-white px-4 py-3 shadow-sm">
                  <span className="h-2 w-2 animate-bounce rounded-full bg-emerald-600 [animation-delay:-0.2s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-emerald-600 [animation-delay:-0.1s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-emerald-600" />
                </div>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {errorBanner && (
          <div className="bg-rose-50 px-4 py-2 text-center text-xs font-medium text-rose-700">
            {errorBanner}
          </div>
        )}

        <div className="bg-[#f0f2f5] px-3 pb-2 pt-2.5 sm:px-5">
          <footer className="flex items-center gap-2">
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
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-gray-300 bg-white px-3 text-xs font-medium text-gray-700 transition hover:bg-gray-100 disabled:opacity-50"
            >
              <Paperclip className="h-4 w-4 text-[#008069]" />
              <span className="hidden sm:inline">Resume</span>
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
          <p className="mt-1 text-center text-[10px] text-gray-500">
            By uploading a resume (.pdf / .docx, max 4 MB), you consent to in-memory skill analysis for Alumnx Jobs matching. Delete any chat to wipe saved profile data.
          </p>
        </div>
      </section>
    </div>
  );
}
