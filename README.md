<!--
  What this file does:
  Project documentation for the Alumnx AI Labs FDE Conversational Agent,
  covering capabilities, architecture, folder structure, local setup, evaluation,
  and Vercel deployment instructions.
-->

# Alumnx AI Labs — FDE Conversational Agent

An AI-powered **conversational assistant**, **resume-to-job matcher (via Alumnx Jobs MCP)**, and **Admin Analytics Dashboard** built for **Alumnx AI Labs** as part of the **AI FDE Talent Hunt**.

---

## 1. What It Does

1. **Knowledge-Grounded Chat (Scope 1):**
   - Streams warm, concise replies grounded strictly in the official Alumnx AI Labs Knowledge Base (`src/data/kb/*`).
   - Refuses to guess or hallucinate when details are missing—handing Alumnx policy gaps to support and politely scoping off-topic asks.
   - Remembers multi-turn context and persists private conversation history per user in **Supabase PostgreSQL**.
   - Tracks **input, output, thinking, and cached tokens plus estimated USD cost** (`PRICING_VERSION`) at both query and conversation levels.

2. **Resume Analysis & Job Matching via MCP (Scope 2):**
   - Accepts **PDF** and **Word (`.docx`)** resumes (up to `4 MB`, verified via `%PDF` / `PK` magic bytes) in memory without storing raw files.
   - Connects backend-only to **Alumnx Jobs MCP** (`search_jobs_by_resume` + `search_jobs_by_keyword`), deduplicates jobs/locations, **re-ranks** the Top 5 using transparent weighted scoring, and renders clickable **`View Job`** links.
   - **`post_job` is strictly blocked** in code (`src/lib/mcp/alumnxClient.ts`).

3. **Feedback, AI Sentiment & Admin Analytics (Scope 3):**
   - Users can rate any assistant reply as **Happy**, **Neutral**, or **Not happy**.
   - When human feedback is not clicked, Stage 1 infers `ai_sentiment` (including refining the prior turn on follow-ups).
   - **Human Provided** feedback and **AI Evaluated** sentiment stay strictly separated and are visualized on the Admin-only `/analytics` dashboard.

---

## 2. Architecture Overview

See [docs/architecture.md](docs/architecture.md) for the full Mermaid flowchart and safeguard summary.

* **4-Stage Grounded Chat Pipeline (`src/lib/agent/pipeline.ts`):**
  1. **Cache Check (`cache.ts`, `api/chat`):** Checks the L1 in-memory + L2 Supabase FAQ cache (auto-versioned by content hash of `src/data/kb/*` and prompts) for `0`-token repeat hits.
  2. **Stage 1 (`classifier.ts`):** Fast Gemini JSON call identifying category (5 buckets), sub-intent, entities, KB sections, `"none" | "partial" | "full"` abstention mode, natural `small_talk_reply` for greetings/thanks, and AI sentiment.
  3. **Stage 2 (`kb/loader.ts`):** Deterministic retrieval of intact JSON/Markdown KB sections (minified JSON on load).
  4. **Stage 3 (`agent/responder.ts`):** Live-streamed grounded reply via Gemini `generateContentStream()` (with `0`-token safe templates for full abstentions).
  5. **Stage 4 (`kb/validator.ts`):** Deterministic Output Validation verifying rupee amounts against retrieved context, blocking ungrounded dummy claims, and enforcing the job non-guarantee policy before persistence and `after()` background telemetry.

---

## 3. Why These Technical Decisions?

* **Next.js (TypeScript) + Official `@google/genai` SDK (no LangChain/LangGraph):** Keeps the codebase simple, readable, and deployed as one app on Vercel with `8s × 3` retries (`gemini-3.1-flash-lite` → `gemini-3.5-flash-lite` → `gemini-flash-lite-latest`) and exact per-attempt `usageMetadata` capture.
* **Transparent Job Scoring (`ranker.ts`):** Computes a deterministic 100-point score (**Skills 40% + Experience 25% + Role 20% + Education 15%**) and adds concise explanations while keeping original portal URLs intact.
* **Typed JSON + Section Markdown KB (no Vector DB):** At 17 pages (`~30 KB`), deterministic section loading avoids table-splitting errors, adds `0ms` retrieval overhead, and removes embedding costs.
* **Gemini Native PDF Input + Mammoth DOCX:** Reads PDFs directly via Gemini without serverless worker crashes while capturing exact extraction token costs.
* **Role-Based Auth (`user` vs. `admin`):** Clean Sign In / Create Account with `scrypt` hashes, `HttpOnly`/`SameSite=Lax` signed cookies, IP+email rate limits, and server-enforced `403` protection on `/analytics`.

---

## 4. Folder Structure

```text
├── docs/architecture.md            # System flowchart & rationale
├── eval/
│   ├── dataset.json                # 45-case primary evaluation suite
│   ├── holdout.json                # 25-case holdout suite
│   ├── real-world-cases.json       # 36-case real-world stress suite
│   ├── sentiment-cases.json        # 36-case sentiment evaluation suite
│   ├── run-eval.ts                 # Automated CLI evaluation runner
│   └── run-sentiment-eval.ts       # Sentiment confusion-matrix runner
├── supabase/schema.sql             # 6 PostgreSQL tables (app_users, conversations, messages, llm_usage_logs, rate_limits, cache_entries)
├── src/
│   ├── app/
│   │   ├── page.tsx                # White, black & orange chat UI (/) with server admin redirect
│   │   ├── analytics/page.tsx      # Admin Monthly Analytics & Topic Breakdown (/analytics)
│   │   └── api/                    # /api/auth/*, /api/chat, /api/resume, /api/feedback, /api/conversations, /api/analytics
│   ├── components/                 # Modular auth, chat (ChatComposer, ChatEmptyState), and analytics (AnalyticsCharts, AnalyticsWidgets) components
│   ├── data/kb/                    # 9 structured JSON & Section Markdown Knowledge Base files (including offerings.md)
│   ├── lib/
│   │   ├── agent/                  # Stage 1 classifier (with answer_focus), Stage 3 responder, history helper & pipeline
│   │   ├── analytics/              # Monthly window & 12-topic aggregation (aggregator.ts)
│   │   ├── kb/                     # Stage 2 loader & Stage 4 policy validator
│   │   ├── mcp/                    # Safe Alumnx MCP client (post_job blocked) & jobNormalizer.ts
│   │   ├── resume/                 # PDF/DOCX parser & deterministic job ranker (job_explanations)
│   │   ├── auth.ts                 # scrypt hashing, HMAC cookies & IP extraction
│   │   ├── cache.ts                # Content-hashed L1+L2 cache
│   │   ├── chatPersistence.ts      # Message persistence & background telemetry
│   │   ├── chatStreamClient.ts     # Client SSE stream reader
│   │   ├── gemini.ts               # Gemini SDK wrapper + per-attempt cost accounting
│   │   ├── pricing.ts              # USD cost calculator (PRICING_VERSION)
│   │   └── supabase.ts             # HTTPS Supabase client, soft-delete, usage logger & rate limiters
│   └── types/index.ts              # Shared TypeScript definitions
└── .env.example                    # Template for required environment variables
```

---

## 5. How to Run Locally

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Create Supabase tables:** Paste and run `supabase/schema.sql` in your Supabase SQL Editor.
3. **Configure environment variables:** Copy `.env.example` to `.env.local` and fill in your private keys (`GEMINI_API_KEY`, `GEMINI_MODEL`, `ALUMNX_MCP_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`).
4. **Run evaluations (optional):**
   ```bash
   npm run eval
   npm run eval:holdout
   npm run eval:sentiment
   npx tsx eval/stress-test.ts
   ```
5. **Start the development server:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` for the chat workspace and `http://localhost:3000/analytics` (Admin sign-in required).

---

## 6. Security & Privacy Rules Followed
* All API keys, `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_SECRET`, and `ALUMNX_MCP_URL` live strictly in server environment variables.
* `post_job` is blocked at the MCP allowlist boundary.
* Uploaded resumes are validated by magic bytes (`%PDF` / `PK` `.docx`) and size (`<= 4 MB`), parsed in memory without storing raw files, and scrubbed via soft-delete when users delete a chat (`DELETE /api/conversations`) while preserving monthly aggregate analytics.
* Auth routes enforce both IP and email rate limits; AI routes enforce per-user (`40/hr`) and global daily (`600/day`) caps.

---

## 7. Test Login Credentials (For Evaluators)

- **Standard User (`user` role — Chat & Resume Job Matching):**
  - Email: `user@gmail.com`
  - Password: `password123`
- **Admin (`admin` role — Monthly Analytics Dashboard `/analytics` & Chat via `Open Chat`):**
  - Email: `admin@alumnx.com`
  - Password: `AlumnxAdmin`
