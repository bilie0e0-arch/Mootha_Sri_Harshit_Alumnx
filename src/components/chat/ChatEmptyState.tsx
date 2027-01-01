"use client";

/**
 * Welcome screen displayed in empty chats with quick starter questions.
 */

const STARTER_PROMPTS = [
  "What programs does Alumnx AI Labs offer?",
  "What is the fee for AI FDE Accelerator with placement?",
  "Who founded Alumnx AI Labs?",
  "Can you review my resume and suggest matching jobs?",
];

interface ChatEmptyStateProps {
  userName: string;
  onSelectPrompt: (prompt: string) => void;
}

/** Renders the greeting banner and clickable starter prompt cards. */
export function ChatEmptyState({ userName, onSelectPrompt }: ChatEmptyStateProps) {
  return (
    <div className="mx-auto my-10 w-full max-w-xl text-center">
      <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-orange-600 via-orange-500 to-amber-500 text-base font-bold text-white shadow-xs">
        A
      </div>
      <h2 className="text-lg font-semibold tracking-tight text-zinc-950">
        How can I help you today, {userName}?
      </h2>
      <p className="mt-1.5 text-xs text-zinc-600">
        Ask about Alumnx AI Labs programs, curriculum, fees, or upload a PDF/Word resume
        for matched job openings.
      </p>

      <div className="mt-6 grid grid-cols-1 gap-2.5 text-left sm:grid-cols-2">
        {STARTER_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onSelectPrompt(q)}
            className="rounded-xl border border-orange-200/80 bg-white px-3.5 py-3 text-xs font-medium text-zinc-950 shadow-2xs transition hover:border-orange-400 hover:bg-orange-50/60"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}
