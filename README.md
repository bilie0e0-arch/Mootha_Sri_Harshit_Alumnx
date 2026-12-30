<!--
  What this file does:
  Complete documentation for the Alumnx AI Labs FDE Conversational Agent project,
  covering architecture, technical decisions, local setup, Supabase schema,
  45-question evaluation suite, and Vercel deployment instructions.
-->

# Alumnx AI Labs — FDE Conversational Agent

An AI-powered **WhatsApp-style conversational assistant**, **resume-to-job matcher (via Alumnx Jobs MCP)**, and **Analytics Dashboard** built for **Alumnx AI Labs** as part of the **AI FDE Talent Hunt**.

---

## 1. What It Does

1. **Knowledge-Grounded Chat (Scope 1):**
   - Answers questions strictly from the official Alumnx AI Labs Knowledge Base (`src/data/kb/*`).
   - Refuses to guess or hallucinate when information is missing from the Knowledge Base (e.g., refund policy, EMI, corporate training fees).
   - Remembers context across turns inside a chat and persists conversation history across browser sessions in **Supabase PostgreSQL**.
   - Tracks **input tokens, output tokens, stage-wise usage, and estimated USD cost** at both the **query level** and **conversation level**.

2. **Resume Analysis & Job Matching via MCP (Scope 2):**
   - Accepts **PDF** and **Word (`.docx`)** resumes (up to 4 MB) directly inside the WhatsApp chat UI.
   - Extracts candidate skills, experience, target roles, and education.
   - Connects directly from the backend to the **Alumnx Jobs MCP server** (`search_jobs_by_resume` + `search_jobs_by_keyword`), deduplicates results, **re-ranks** jobs against the candidate's profile with match scores and skill rationale, and displays clickable portal **`View Job`** links.
   - **`post_job` is strictly blocked** in code (`src/lib/mcp/alumnxClient.ts`) so no live portal listings can ever be created.

3. **Feedback, AI Sentiment & Analytics Dashboard (Scope 3):**
   - Users can rate any assistant reply as **Happy**, **Neutral**, or **Not happy**.
   - When a user doesn't click a rating, the classifier infers likely sentiment from conversation context on the next turn.
   - **Human Provided** feedback and **AI Evaluated** sentiment are stored in separate columns and strictly separated on the `/analytics` dashboard.
   - `/analytics` displays KPIs, Question Types (5 categories), Sentiment Distribution, Feedback Source split, daily Token & Cost Trends, Stage-Wise Cost Breakdown, and Recent Conversations.

---

## 2. Architecture Overview

See [docs/architecture.md](docs/architecture.md) for the full Mermaid flowchart.

* **4-Stage Grounded Chat Pipeline (`src/lib/agent/pipeline.ts`):**
  1. **Pre-Router (`pipeline.ts`, `api/chat`):** Validates input, handles simple greetings in `0` LLM calls, and checks the versioned (`v2`) context-free first-turn FAQ cache (`0` LLM calls + `0`-token audit log).
  2. **Stage 1 (`classifier.ts`):** Single fast Gemini JSON call identifying the top-level category (`Programs & Courses`, `Job Opportunities`, `Admission & Cohorts`, `Career Guidance`, `Others`), sub-intent, follow-up entities, required KB sections, abstention flag, and current/prior AI sentiment.
  3. **Stage 2 (`kb/loader.ts`):** Deterministic retrieval of intact JSON/Markdown KB sections (preserving pricing tables, GST breakdowns, weekly syllabus, and schedule conflict metadata).
  4. **Stage 3 (`agent/responder.ts`):** Grounded WhatsApp-style response generator (with fast `0`-generation-token abstention for confirmed KB gaps).
  5. **Stage 4 (`kb/validator.ts`):** Deterministic Output Validation & Policy Enforcement blocking ungrounded dummy claims and enforcing job-guarantee/abstention policies before delivery.

---

## 3. Why These Technical Decisions?

* **Next.js (TypeScript) + Official `@google/genai` SDK (no LangChain/LangGraph):** Keeps the codebase simple, readable, and deployed as one Next.js app on Vercel with configurable execution limits, bounded `10s × 2` retries, and direct access to Gemini `usageMetadata` per stage (input, output, thinking, and cached tokens).
* **Transparent Job Scoring (`ranker.ts`):** Deduplicates parallel MCP results (`search_jobs_by_resume` + `search_jobs_by_keyword`), computes a deterministic 100-point score (**Skills 40% + Experience 25% + Role 20% + Education 15%**), and adds concise match explanations while preserving original portal URLs.
* **Typed JSON + Section Markdown KB (no Vector DB):** The official KB is 17 pages where prices, GST, weekly tables, and alumni quotes belong together. Deterministic section loading eliminates table-splitting errors and lowers input token cost.
* **Gemini Native PDF Input + Mammoth DOCX:** Reading PDFs directly via Gemini avoids `pdfjs-dist` serverless worker crashes on Vercel while capturing exact extraction token costs.
* **Supabase PostgreSQL via HTTPS REST:** Avoids serverless TCP connection-pool limits and persists cross-session chats, stage-wise cost logs, and feedback cleanly.

* **Role-Based Access (`user` vs. `admin`):** Regular learners sign in (or click **Continue as Demo Student**) to keep their conversation history and resume matches private across sessions and devices, while the `/analytics` dashboard is restricted server-side to **Alumnx Admin** accounts.

---

## 4. Folder Structure

```text
├── docs/architecture.md            # System flowchart & rationale
├── eval/
│   ├── dataset.json                # 45 test cases across 4 failure modes
│   └── run-eval.ts                 # Automated CLI evaluation runner
├── supabase/schema.sql             # 4 PostgreSQL tables
├── src/
│   ├── app/
│   │   ├── page.tsx                # WhatsApp chat UI (/)
│   │   ├── analytics/page.tsx      # Scope 3 Analytics Dashboard (/analytics)
│   │   └── api/                    # /api/chat, /api/resume, /api/feedback, /api/conversations, /api/analytics
│   ├── components/                 # Modular chat & analytics UI components
│   ├── data/kb/                    # Typed JSON & Section Markdown Knowledge Base
│   ├── lib/
│   │   ├── agent/                  # Stage 1 classifier, Stage 3 responder, pipeline
│   │   ├── kb/                     # Stage 2 loader & Stage 4 policy validator
│   │   ├── mcp/                    # Safe Alumnx MCP client (post_job blocked)
│   │   ├── resume/                 # PDF/DOCX parser & custom job re-ranker
│   │   ├── gemini.ts               # Gemini SDK wrapper + token extraction
│   │   ├── pricing.ts              # USD cost calculator
│   │   └── supabase.ts             # Supabase client, cost logger & rate limiter
│   └── types/index.ts              # Shared TypeScript definitions
└── .env.example                    # Safe template for required environment variables
```

---

## 5. How to Run Locally

### Prerequisites
* Node.js 20+ and npm
* A free **Supabase** project
* A **Google Gemini API key**
* Your personal **Alumnx Jobs MCP URL** from `https://alumnx.com/jobs` (*Connect through MCP*)

### Setup Steps
1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Create the Supabase tables:**
   * Open your Supabase project → **SQL Editor**.
   * Paste and run the contents of `supabase/schema.sql`.

3. **Configure environment variables:**
   * Copy `.env.example` to `.env.local`:
     ```bash
     cp .env.example .env.local
     ```
   * Fill in your real private values in `.env.local`:
     ```env
     GEMINI_API_KEY=...
     GEMINI_MODEL=gemini-3.1-flash-lite
     ALUMNX_MCP_URL=https://api.alumnx.com/mcp/...
     SUPABASE_URL=https://your-project.supabase.co
     SUPABASE_SERVICE_ROLE_KEY=...
     AUTH_SECRET=change_this_to_a_long_random_secret_string
     ADMIN_EMAIL=admin@alumnx.com
     ADMIN_PASSWORD=choose_a_strong_admin_password_here
     ```

4. **Run the 45-question Knowledge Base evaluation suite:**
   ```bash
   npm run eval
   ```
   Measures **Classification Accuracy**, **Retrieval Accuracy**, **Supported Groundedness**, and **Genuine KB Gap Handling** separately.

5. **Start the development server:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` for the WhatsApp chat UI and `http://localhost:3000/analytics` for the Analytics Dashboard.

---

## 6. Deploying to Vercel (Free Tier)

1. Push this repository to GitHub (never commit `.env.local`).
2. Import the repository in **Vercel** (Framework Preset: **Next.js**).
3. Add the 5 environment variables from `.env.example` under **Project Settings → Environment Variables**.
4. Deploy. No test login is required—the app opens directly into the WhatsApp-style workspace with cross-session conversation persistence.

---

## 7. Security & Privacy Rules Followed
* All API keys, Supabase service keys, and personal `ALUMNX_MCP_URL` are kept strictly in environment variables on the server.
* `post_job` is never exposed or callable by the MCP client.
* Uploaded resumes are validated by file signature (`%PDF` / `PK` `.docx`) and size (`<= 4 MB`), parsed in memory, and never stored as raw files; users can delete chats and saved profiles anytime (`DELETE /api/conversations`).
* Auth endpoints (`/api/auth/login`, `/api/auth/register`) and AI routes enforce sliding-window rate limits plus a global daily request cap.
