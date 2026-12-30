/**
 * What this file does:
 * Minimal starter home page so the Next.js build compiles cleanly in Batch 2.
 * We will replace this with the full WhatsApp-style chat interface in Batch 5.
 */

export default function HomePage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="rounded-xl bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold text-emerald-800">
          Alumnx AI Labs Assistant
        </h1>
        <p className="mt-1 text-sm text-gray-600">
          Backend and evaluation foundation is ready. Full chat UI coming next.
        </p>
      </div>
    </main>
  );
}
