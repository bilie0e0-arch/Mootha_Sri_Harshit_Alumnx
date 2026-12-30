<!--
  What this file does:
  Final v3.1 Agent Architecture Flowchart and Technical Rationale for the Alumnx AI FDE Talent Hunt
  (concise 60-second visual flow + precise technical decisions for submission).
-->

# Alumnx AI Labs — FDE Conversational Agent Architecture (v3.1)

## 1. Customer Problem Statement
Alumnx AI Labs needs a web-based **WhatsApp-style AI Assistant** that:
1. Answers prospective learners' questions **accurately and strictly from the Alumnx Knowledge Base** without inventing fees, dates, or job guarantees.
2. Persists multi-turn conversations across sessions privately per user profile.
3. Accepts **PDF / Word (`.docx`) resumes** with privacy safeguards, connects to **Alumnx Jobs via MCP**, and **re-ranks** jobs using transparent weighted criteria rather than returning raw MCP results unchanged.
4. Tracks **stage-wise token usage (input, output, thinking, cached when exposed) and estimated USD cost** at both query and conversation levels.
5. Collects **Human Provided** feedback (`Happy / Neutral / Not happy`), infers **AI Evaluated** sentiment whenever human feedback is absent, keeps both strictly separated, and exposes metrics on an **Admin-protected Analytics Dashboard**.

---

## 2. Clean 60-Second Architecture Flowchart

```mermaid
flowchart TD
    U["User / Student (WhatsApp Chat UI)"] --> AUTH["Auth & RBAC (HttpOnly Signed Cookie, Rate-Limited)"]
    ADMIN["Alumnx Admin (/analytics)"] --> AUTH

    AUTH -->|"Text Query"| PRE["Lightweight Pre-Router (Validation, 0-LLM Greeting & Context-Free FAQ Cache)"]
    PRE -->|"0-LLM Hit (Greeting or First-Turn FAQ)"| OUT["Response + Audit Log"]
    PRE -->|"Cache Miss / Multi-Turn"| C1["Stage 1: Intent, Entities, KB Routing & Sentiment (Gemini JSON)"]
    C1 --> C2["Stage 2: Deterministic Intact KB Loader (8 JSON/MD Files)"]
    C2 --> C3["Stage 3: Grounded Reply or 0-Gen Abstention (Gemini)"]
    C3 --> C4["Stage 4: Deterministic Output Validation & Policy Enforcement"]
    C4 --> OUT

    AUTH -->|"Upload PDF / DOCX <= 4 MB"| R1["Stage 1: Signature Check & In-Memory Parse (Gemini PDF / Mammoth)"]
    R1 --> R2["Stage 2: Parallel Alumnx MCP (search_jobs_by_resume + cached keyword; post_job BLOCKED)"]
    R2 --> R3["Stage 3: Deduplicate & Weighted Score (Skills 40% + Exp 25% + Role 20% + Edu 15%)"]
    R3 --> R4["Stage 4: Top-5 Rationale & Exact Portal URLs"]
    R4 --> OUT

    AUTH -->|"Human Feedback Click"| FB["Save human_feedback Separately"]
    OUT --> DB[("Supabase PostgreSQL (6 Tables via HTTPS)")]
    FB --> DB
    AUTH -->|"Admin Only (403 for Users)"| ANA["GET /api/analytics"] <--> DB
    MCP[("Alumnx Jobs MCP Server")] <--> R2
```

---

## 3. Key Technical Decisions & Safeguards (v3.1)

| Area | Decision | Why This Works Best |
| :--- | :--- | :--- |
| **Knowledge Base** | **Typed JSON + Section Markdown** (no Vector DB) | The KB is 17 pages where fees, GST, weekly tables, and alumni quotes belong together. Deterministic section loading preserves table integrity, adds `0ms` retrieval overhead, and avoids `$0` embedding costs. |
| **Pre-Router & Caching** | **Two-Tier Versioned TTL Cache (`v2`)** | **FAQ Cache (24h)** applies *only* to context-free, first-turn non-resume queries (never personalized follow-ups) and writes a `0`-token audit log. **MCP Cache (15m)** caches keyword searches. |
| **Grounding Guard** | **Deterministic Output Validation & Policy Enforcement** | Validates abstention compliance, blocks ungrounded dummy claims (`AI FDE Apprenticeship`, `12 weeks`), and enforces the non-guarantee policy before returning any reply. |
| **Job Ranking** | **Transparent 100-Point Scoring + LLM Rationale** | Combines parallel MCP calls (`search_jobs_by_resume` + `search_jobs_by_keyword`), deduplicates, scores deterministically (**Skills 40%, Experience 25%, Role 20%, Education 15%**), and explains matched vs. missing skills with canonical Apply URLs. |
| **Security & Privacy** | **Role-Based Auth + In-Memory Resume Processing** | `scrypt` passwords, `HttpOnly`/`SameSite=Lax`/`Secure` signed cookies, auth endpoint rate limits, `403` Admin guard on `/analytics`, PDF/DOCX magic-byte signature validation (`<= 4 MB`), explicit consent, no raw resume file storage, and user-initiated chat/profile deletion (`DELETE /api/conversations`). |
| **Hosting & Cost** | **Next.js on Vercel + Supabase HTTPS + Gemini 3.1 Flash-Lite** | Serverless deployment with configurable execution limits (`maxDuration = 60`), bounded `10s × 2` retries (`3.1-flash-lite` → `3.5-flash-lite`), global daily request cap, and stage-wise estimated USD tracking (kept separate from live billing). |
