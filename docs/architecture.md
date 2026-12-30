<!--
  What this file does:
  Clean Agent Architecture Flowchart and Design Rationale for the Alumnx AI FDE Talent Hunt
  (ready to attach or summarize for the Architecture Submission Form).
-->

# Alumnx AI Labs — FDE Conversational Agent Architecture

## 1. Customer Problem Statement
Alumnx AI Labs needs a single web-based **WhatsApp-style AI Assistant** that:
1. Answers prospective learners' questions **accurately and strictly from the Alumnx Knowledge Base** without making up prices, dates, or guarantees.
2. Remembers conversations across turns and across visits.
3. Accepts **PDF / Word resumes** in chat, connects to the **Alumnx Jobs MCP server**, and **re-ranks** jobs with clear match reasons rather than dumping raw results.
4. Tracks **stage-wise tokens and USD cost** per query and per conversation.
5. Collects **explicit user feedback** (`Happy / Neutral / Not happy`), infers **AI sentiment** when users don't click, keeps both strictly separate, and visualizes everything in an **Analytics Dashboard**.

---

## 2. End-to-End Agent Flowchart

```mermaid
flowchart TD
    U["User in WhatsApp Web UI (/)"] -->|Text Question| C1
    U -->|Upload PDF / DOCX <= 4 MB| R1
    U -->|Click Happy / Neutral / Not happy| FB["POST /api/feedback -> Save Human Feedback"]
    ADMIN["Alumnx Team (/analytics)"] -->|"GET /api/analytics"| DB[("Supabase PostgreSQL")]

    subgraph S1["Scope 1: 4-Stage Knowledge-Grounded Chat (/api/chat)"]
        C1["Stage 1: Gemini Intent, Entity & Prior-Mood Classifier<br/>(5 categories + sub-intent + follow-up context)"]
        C2["Stage 2: Deterministic Retrieval Controller<br/>(Loads intact JSON/Markdown KB sections; checks conflicts & gaps)"]
        C3["Stage 3: Gemini Grounded Response Generator<br/>(Strict KB-only facts, or polite abstention)"]
        C4["Stage 4: Policy & Grounding Guard<br/>(Blocks dummy dates/fees, checks job-guarantee disclaimer)"]
        C1 --> C2 --> C3 --> C4
    end

    subgraph S2["Scope 2: Resume & Safe MCP Job Matcher (/api/resume)"]
        R1["Stage 1: Extract Profile JSON<br/>(Gemini PDF Reader / Mammoth DOCX)"]
        R2["Stage 2: Parallel MCP Job Search<br/>(search_jobs_by_resume + search_jobs_by_keyword; post_job BLOCKED)"]
        R3["Stage 3: Custom Scoring & Re-Ranker<br/>(Deduplicate, score skill/experience fit, explain match & gaps)"]
        R4["Stage 4: Portal Link Integrity Check<br/>(Exact View Job URLs + save active profile for follow-ups)"]
        R1 --> R2 --> R3 --> R4
    end

    MCP[("Alumnx Jobs MCP Server<br/>https://api.alumnx.com/mcp/...")]
    R2 <--> MCP
    C2 -.->|Optional keyword job follow-up| MCP

    C1 -->|Tokens + Cost| LOG["Stage-Wise Token & Cost Ledger"]
    C3 -->|Tokens + Cost| LOG
    R1 -->|Tokens + Cost| LOG
    R3 -->|Tokens + Cost| LOG

    C4 --> DB
    R4 --> DB
    FB --> DB
    LOG --> DB
```

---

## 3. Key Technical Decisions (Simple & Defensible)

| Decision | Choice | Why This Works Best |
| :--- | :--- | :--- |
| **Knowledge Base Retrieval** | **Typed JSON + Section Markdown** (no Vector DB) | The KB is 17 pages where prices, GST, weekly tables, and alumni quotes belong together. Deterministic section loading avoids table-splitting hallucinations and reduces token cost. |
| **Backend & LLM SDK** | **Next.js (TypeScript) + Official `@google/genai` SDK** | Single serverless deployment on Vercel (zero spin-down sleep) and direct access to exact `usageMetadata` per stage without heavy framework wrappers. |
| **Database** | **Supabase PostgreSQL (4 tables)** | Persists cross-session chats, stage-wise token/cost logs, and cleanly separates `human_feedback` vs. `ai_sentiment` over HTTPS. |
| **MCP Security** | **Whitelisted Client Wrapper** | Exposes only `search_jobs_by_resume` and `search_jobs_by_keyword`; `post_job` is never registered or callable. Keys & personal MCP URL stay strictly in env vars. |
| **Quality Assurance** | **45-Question Eval Dataset** | Evaluates 4 distinct failure modes (`Classification`, `Retrieval`, `Unsupported Answers`, `Genuine KB Gaps`) before UI build. |
