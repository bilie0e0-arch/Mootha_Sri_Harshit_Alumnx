"use client";

/**
 * Sticky bottom message composer with PDF/DOCX resume attachment and
 * uninterrupted keyboard focus across message submissions.
 */

import type { RefObject } from "react";
import { ArrowUp, Paperclip } from "lucide-react";

interface ChatComposerProps {
  inputText: string;
  isSending: boolean;
  chatInputRef: RefObject<HTMLInputElement | null>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onInputChange: (value: string) => void;
  onSend: () => void;
  onFileSelected: (file: File) => void;
}

/** Renders the chat text box, resume upload button, and send control. */
export function ChatComposer({
  inputText,
  isSending,
  chatInputRef,
  fileInputRef,
  onInputChange,
  onSend,
  onFileSelected,
}: ChatComposerProps) {
  return (
    <div className="border-t border-orange-200/60 bg-white px-4 pb-3 pt-3 sm:px-8">
      <div className="mx-auto max-w-3xl">
        <footer className="flex items-center gap-2 rounded-2xl border border-zinc-300 bg-white px-2.5 py-2 shadow-xs transition focus-within:border-orange-500 focus-within:ring-2 focus-within:ring-orange-500/15">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="hidden"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              if (chosen) onFileSelected(chosen);
              e.target.value = "";
            }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            title="Upload PDF or Word (.docx) resume"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50/75 px-2.5 text-xs font-medium text-zinc-950 transition hover:border-orange-400 hover:bg-orange-100/80 disabled:opacity-50"
          >
            <Paperclip className="h-4 w-4 text-orange-600" />
            <span className="hidden sm:inline">Resume</span>
          </button>

          <input
            ref={chatInputRef}
            type="text"
            autoFocus
            value={inputText}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder="Ask a question or attach your resume (.pdf / .docx)..."
            readOnly={isSending}
            className="h-9 flex-1 bg-transparent px-1 text-sm text-zinc-950 outline-none placeholder:text-zinc-400"
          />

          <button
            type="button"
            onClick={onSend}
            disabled={!inputText.trim() || isSending}
            title="Send message"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 text-white shadow-xs transition hover:from-orange-700 hover:to-orange-600 disabled:bg-zinc-200 disabled:bg-none disabled:text-zinc-400"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </footer>

        <p className="mt-1.5 text-center text-[10px] text-zinc-500">
          Resumes (.pdf / .docx, max 4 MB) are parsed in memory only &mdash; raw files are
          never saved. Delete any chat to remove saved profile context.
        </p>
      </div>
    </div>
  );
}
