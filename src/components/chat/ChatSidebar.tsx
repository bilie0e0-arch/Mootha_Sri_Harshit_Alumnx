"use client";

/**
 * What this file does:
 * Minimalist monochrome sidebar displaying the signed-in user's private
 * conversation history, New Chat button, delete controls, Sign Out,
 * and (strictly for Admin accounts) a link to the Analytics Dashboard.
 */

import Link from "next/link";
import { BarChart3, LogOut, Plus, ShieldCheck, Trash2 } from "lucide-react";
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

const MOOD_LABEL: Record<string, string> = {
  happy: "Happy",
  neutral: "Neutral",
  not_happy: "Not happy",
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
  const initial = (user.name?.trim().charAt(0) || "U").toUpperCase();

  return (
    <aside className="flex h-full w-full flex-col border-r border-orange-200/70 bg-gradient-to-b from-orange-50/45 via-white to-white md:w-72 md:shrink-0">
      {/* Brand + New Chat Button */}
      <div className="border-b border-orange-200/60 p-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-orange-600 via-orange-500 to-amber-500 text-sm font-bold text-white shadow-xs">
            A
          </div>
          <div>
            <p className="text-sm font-semibold leading-tight text-zinc-950">
              Alumnx AI Labs
            </p>
            <p className="text-[11px] text-zinc-600">FDE Assistant</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onNewChat}
          className="mt-3.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-600 to-orange-500 px-3 py-2 text-xs font-medium text-white shadow-xs transition hover:from-orange-700 hover:to-orange-600"
        >
          <Plus className="h-3.5 w-3.5" />
          New Chat
        </button>
      </div>

      {/* Private Conversation History */}
      <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
        {conversations.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-zinc-500">
            No conversations yet. Start a new chat or upload a resume.
          </div>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const totalTokens =
              (conv.total_input_tokens ?? 0) + (conv.total_output_tokens ?? 0);

            return (
              <div
                key={conv.id}
                className={`group flex w-full items-center justify-between rounded-lg px-3 py-2.5 transition ${
                  isActive
                    ? "bg-white shadow-xs ring-1 ring-orange-400/70"
                    : "hover:bg-orange-50/60"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className="flex min-w-0 flex-1 flex-col gap-1 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-zinc-950">
                      {conv.title}
                    </span>
                    <span className="shrink-0 text-[10px] text-zinc-400">
                      {new Date(conv.updated_at).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                      })}
                    </span>
                  </div>
                  {isAdmin && (
                    <div className="flex items-center justify-between text-[10px] text-zinc-500">
                      <span>
                        {totalTokens.toLocaleString()} tok &middot; $
                        {Number(conv.total_cost_usd ?? 0).toFixed(4)}
                      </span>
                      {conv.final_sentiment && (
                        <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[9px] font-medium text-orange-800">
                          {MOOD_LABEL[conv.final_sentiment] ?? conv.final_sentiment}
                        </span>
                      )}
                    </div>
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteConversation(conv.id);
                  }}
                  title="Delete chat and clear resume data"
                  aria-label="Delete chat"
                  className="ml-1.5 shrink-0 rounded p-1.5 text-zinc-400 transition hover:bg-orange-100 hover:text-orange-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Account Strip + Admin Analytics Link */}
      <div className="border-t border-orange-200/60 bg-white p-3">
        {isAdmin && (
          <Link
            href="/analytics"
            className="mb-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50 px-3 py-2 text-xs font-medium text-zinc-950 transition hover:bg-orange-100"
          >
            <BarChart3 className="h-3.5 w-3.5 text-orange-600" />
            Admin Analytics
          </Link>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-xs font-semibold text-white">
              {initial}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1">
                <p className="truncate text-xs font-semibold text-zinc-950">
                  {user.name}
                </p>
                {isAdmin && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-orange-600 px-1.5 py-0.5 text-[9px] font-medium text-white">
                    <ShieldCheck className="h-2.5 w-2.5" />
                    Admin
                  </span>
                )}
              </div>
              <p className="truncate text-[10px] text-zinc-500">{user.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            className="shrink-0 rounded-lg p-1.5 text-zinc-500 transition hover:bg-orange-50 hover:text-orange-600"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
