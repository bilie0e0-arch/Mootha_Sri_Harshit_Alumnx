<!--
  What this file does:
  Final Agent Architecture Flowchart and Design Rationale for the Alumnx AI FDE Talent Hunt
  (ready to attach or summarize for the Architecture Submission Form).
-->

# Alumnx AI Labs — FDE Conversational Agent Architecture (v3.0)

## 1. Customer Problem Statement
Alumnx AI Labs needs a single web-based **WhatsApp-style AI Assistant** that:
1. Answers prospective learners' questions **accurately and strictly from the Alumnx Knowledge Base** without making up prices, dates, or guarantees.
2. Remembers conversations across turns and across visits per user profile.
3. Accepts **PDF / Word (`.docx`) resumes** in chat, connects to the **Alumnx Jobs MCP server**, and **re-ranks** jobs with clear match reasons rather than dumping raw results.
4. Tracks **stage-wise tokens (including thinking tokens) and USD cost** per query and per conversation.
5. Collects **explicit user feedback** (`Happy / Neutral / Not happy`), infers **AI sentiment** whenever human feedback is missing, keeps both strictly separate, and visualizes everything in an **Admin-protected Analytics Dashboard**.

---

## 2. End-to-End Agent Flowchart

```mermaid
flowchart TD
    U["User / Student (WhatsApp Chat UI)"] --> AUTH["Auth & RBAC (scrypt + HMAC-SHA256 Cookie)"]
    ADMIN["Alumnx Admin (/analytics)"] --> AUTH

    AUTH -->|"User / Demo / Admin: Text Query"| CHAT_API["POST /api/chat (Per-User + Global Daily Cap)"]
    AUTH -->|"Upload PDF / DOCX <= 4 MB"| RES_API["POST /api/resume (In-Memory Parse)"]
    AUTH -->|"Delete Chat / Wipe Resume"| DEL_API["DELETE /api/conversations"]
    AUTH -->|"Click Happy / Neutral / Not happy"| FB_API["POST /api/feedback"]
    AUTH -->|"Admin Only (403 for Users)"| ANA_API["GET /api/analytics"]

    CHAT_API --> CACHE["Versioned TTL Cache (kb_faq v2 / mcp_keyword)"]
    CACHE -->|"Hit: 0 tok, $0.00 + audit log"| DB[("Supabase PostgreSQL (6 Tables via HTTPS)")]
    CACHE -->|"Miss (0-tok greeting check first)"| C1["Stage 1: Intent, Entities, Sections & Current/Prior Mood (Gemini JSON)"]
    C1 --> C2["Stage 2: Deterministic Intact KB Loader (8 JSON/MD Files)"]
    C2 --> C3["Stage 3: Grounded Reply or 0-Token Abstention (Gemini)"]
    C3 --> C4["Stage 4: Non-Mutating Policy & Grounding Guard"]
    C4 --> DB

    RES_API --> R1["Stage 1: Extract Profile JSON (Gemini PDF / Mammoth DOCX)"]
    R1 --> R2["Stage 2: Parallel Alumnx MCP (search_jobs_by_resume + keyword; post_job BLOCKED)"]
    R2 --> R3["Stage 3: Deduplicate, Score Top 12 & Re-Rank Top 5 (Exact Portal URLs)"]
    R3 --> DB

    MCP[("Alumnx Jobs MCP Server")] <--> R2
    FB_API --> DB
    ANA_API --> DB
```

---

## 3. Key Technical Decisions (Simple & Defensible)

| Decision | Choice | Why This Works Best |
| :--- | :--- | :--- |
| **Knowledge Base Retrieval** | **Typed JSON + Section Markdown** (no Vector DB) | The KB is 17 pages where prices, GST, weekly tables, and alumni quotes belong together. Deterministic section loading avoids table-splitting hallucinations, runs in 0ms, and cuts input tokens ~60–70%. |
| **Backend & LLM SDK** | **Next.js (TypeScript) + Official `@google/genai` SDK** | Single serverless deployment on Vercel (zero spin-down sleep), direct access to `usageMetadata` (including thinking tokens), and `10s × 2` retry/fallback inside Vercel's 60s limit. |
| **Database & Caching** | **Supabase PostgreSQL (6 tables via HTTPS)** | Persists private per-user chats, stage-wise token/cost logs, `human_feedback` vs `ai_sentiment`, rate limits (per-user + global daily cap), and versioned TTL caching. |
| **MCP Security** | **Whitelisted Client Wrapper** | Exposes only `search_jobs_by_resume` and `search_jobs_by_keyword`; `post_job` is never callable. Keys & personal MCP URL stay strictly in env vars. |
| **Quality Assurance** | **45-Question Eval Dataset** | Evaluates 4 distinct failure modes (`Classification`, `Retrieval`, `Unsupported Answers`, `Genuine KB Gaps`) independently. |
