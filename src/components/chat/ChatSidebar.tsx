"use client";

/**
 * What this file does:
 * WhatsApp-style conversation sidebar allowing users to start new chats,
 * revisit previous sessions across browser reloads, inspect conversation-level
 * cost totals, switch visitor profile IDs, and jump to the Analytics Dashboard.
 */

import Link from "next/link";
import { BarChart3, MessageSquarePlus, UserCheck } from "lucide-react";
import type { ConversationRecord } from "@/types";

interface ChatSidebarProps {
  conversations: ConversationRecord[];
  activeConversationId: string | null;
  visitorId: string;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onSwitchVisitor: (newId: string) => void;
}

const MOOD_EMOJI: Record<string, string> = {
  happy: "😊",
  neutral: "😐",
  not_happy: "😞",
};

export function ChatSidebar({
  conversations,
  activeConversationId,
  visitorId,
  onSelectConversation,
  onNewChat,
  onSwitchVisitor,
}: ChatSidebarProps) {
  const handleChangeVisitor = () => {
    const next = window.prompt(
      "Enter a Profile/Session ID to load or test cross-session history:",
      visitorId
    );
    if (next && next.trim().length >= 3) {
      onSwitchVisitor(next.trim());
    }
  };

  return (
    <aside className="flex h-full w-full flex-col border-r border-gray-200 bg-white md:w-80 md:shrink-0">
      {/* Top Bar */}
      <div className="flex items-center justify-between bg-[#008069] px-4 py-3 text-white">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white font-bold text-[#008069]">
            A
          </div>
          <div>
            <p className="text-sm font-semibold leading-tight">Alumnx AI Labs</p>
            <p className="text-[11px] text-emerald-100">FDE Assistant</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onNewChat}
            title="New conversation"
            className="rounded-lg bg-white/15 p-2 text-white transition hover:bg-white/25"
          >
            <MessageSquarePlus className="h-4 w-4" />
          </button>
          <Link
            href="/analytics"
            title="Analytics Dashboard"
            className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-[#008069] transition hover:bg-emerald-50"
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Analytics
          </Link>
        </div>
      </div>

      {/* Visitor Profile Indicator (frictionless cross-session switching without login wall) */}
      <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-600">
        <span className="flex items-center gap-1.5 truncate">
          <UserCheck className="h-3.5 w-3.5 text-emerald-700" />
          <span className="truncate font-mono text-[11px]">{visitorId}</span>
        </span>
        <button
          type="button"
          onClick={handleChangeVisitor}
          className="shrink-0 font-medium text-emerald-700 hover:underline"
        >
          Switch ID
        </button>
      </div>

      {/* Conversation History List */}
      <div className="flex-1 overflow-y-auto">
        {conversations.length === 0 ? (
          <div className="p-6 text-center text-xs text-gray-500">
            No previous chats yet. Ask a question or upload a resume to start!
          </div>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const totalTokens = (conv.total_input_tokens ?? 0) + (conv.total_output_tokens ?? 0);

            return (
              <button
                key={conv.id}
                type="button"
                onClick={() => onSelectConversation(conv.id)}
                className={`flex w-full flex-col gap-1 border-b border-gray-100 px-4 py-3 text-left transition ${
                  isActive ? "bg-[#f0f2f5]" : "hover:bg-gray-50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-gray-900">
                    {conv.title}
                  </span>
                  <span className="shrink-0 text-[11px] text-gray-400">
                    {new Date(conv.updated_at).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-gray-500">
                  <span>
                    {totalTokens.toLocaleString()} tok &middot; $
                    {Number(conv.total_cost_usd ?? 0).toFixed(4)}
                  </span>
                  {conv.final_sentiment && (
                    <span>{MOOD_EMOJI[conv.final_sentiment] ?? ""}</span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
