"use client";

/**
 * What this file does:
 * WhatsApp-style conversation sidebar allowing the signed-in user to start
 * new chats, revisit their own private sessions across devices/reloads, view
 * conversation cost totals, sign out, and (for Admin users only) open Analytics.
 */

import Link from "next/link";
import { BarChart3, LogOut, MessageSquarePlus, ShieldCheck, Trash2, User } from "lucide-react";
import type { AuthUser, ConversationRecord } from "@/types";

interface ChatSidebarProps {
  user: AuthUser;
  conversations: ConversationRecord[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onNewChat: () => void;
  onLogout: () => void;
}

const MOOD_EMOJI: Record<string, string> = {
  happy: "😊",
  neutral: "😐",
  not_happy: "😞",
};

export function ChatSidebar({
  user,
  conversations,
  activeConversationId,
  onSelectConversation,
  onDeleteConversation,
  onNewChat,
  onLogout,
}: ChatSidebarProps) {
  const isAdmin = user.role === "admin";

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

          {/* Analytics Dashboard link is visible ONLY to Alumnx Admins */}
          {isAdmin && (
            <Link
              href="/analytics"
              title="Analytics Dashboard"
              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-[#008069] transition hover:bg-emerald-50"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Analytics
            </Link>
          )}
        </div>
      </div>

      {/* Logged-in User Profile Strip */}
      <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-700">
        <div className="flex min-w-0 items-center gap-2">
          {isAdmin ? (
            <ShieldCheck className="h-4 w-4 shrink-0 text-indigo-600" />
          ) : (
            <User className="h-4 w-4 shrink-0 text-emerald-700" />
          )}
          <div className="min-w-0">
            <p className="truncate font-semibold text-gray-900">
              {user.name}{" "}
              {isAdmin && (
                <span className="ml-1 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                  Admin
                </span>
              )}
            </p>
            <p className="truncate text-[10px] text-gray-500">{user.email}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          title="Sign out"
          className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-gray-600 hover:bg-gray-200"
        >
          <LogOut className="h-3 w-3" />
          Sign out
        </button>
      </div>

      {/* Private Conversation History List */}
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
              <div
                key={conv.id}
                className={`group flex w-full items-center justify-between border-b border-gray-100 px-4 py-3 transition ${
                  isActive ? "bg-[#f0f2f5]" : "hover:bg-gray-50"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className="flex min-w-0 flex-1 flex-col gap-1 text-left"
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
                <button
                  type="button"
                  onClick={() => onDeleteConversation(conv.id)}
                  title="Delete chat and clear resume data"
                  className="ml-2 shrink-0 rounded p-1.5 text-gray-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
