<!--
  What this file does:
  Current Agent Architecture Flowchart and Technical Rationale for the Alumnx AI Labs
  FDE Conversational Agent (SSE streaming, content-hashed caching, Stage 4 validation,
  RBAC auth, in-memory resume matching, and Admin analytics).
-->

# Alumnx AI Labs — FDE Conversational Agent Architecture

## 1. Customer Problem Statement
Alumnx AI Labs needs a web-based AI Assistant that:
1. Answers user questions **accurately from the Alumnx Knowledge Base** without inventing fees, dates, or job guarantees.
2. Persists multi-turn conversations privately per authenticated user profile.
3. Accepts **PDF / Word (`.docx`) resumes** with privacy safeguards, connects to **Alumnx Jobs via MCP**, and **re-ranks** jobs using transparent weighted criteria rather than returning raw MCP results unchanged.
4. Tracks **stage-wise token usage (input, output, thinking, cached when exposed) and estimated USD cost** at both query and conversation levels.
5. Collects **Human Provided** feedback (`Happy / Neutral / Not happy`), infers **AI Evaluated** sentiment when human feedback is absent, keeps both strictly separated, and exposes metrics on an **Admin-protected Analytics Dashboard**.

---

## 2. Clean 60-Second Architecture Flowchart

```mermaid
flowchart TD
    U["User (White/Black/Orange Chat UI)"] --> AUTH["Auth & RBAC (HttpOnly Signed Cookie, IP+Email Rate Limits)"]
    ADMIN["Alumnx Admin (/analytics)"] --> AUTH

    AUTH -->|"Text Query"| PRE["Context-Free FAQ Cache (L1 Memory + L2 Supabase, Content-Hashed)"]
    PRE -->|"Cache Hit (0 Tokens)"| OUT["SSE Response + Background after() Telemetry"]
    PRE -->|"Cache Miss / Multi-Turn"| C1["Stage 1: Intent, Entities, KB Routing, Small-Talk & Sentiment (Gemini JSON)"]
    C1 -->|"Greeting / Small-Talk (1 Call)"| OUT
    C1 -->|"KB / Job Question"| C2["Stage 2: Deterministic Intact KB Loader (9 JSON/MD Files)"]
    C2 --> C3["Stage 3: Live-Streamed Grounded Reply or Safe Abstention (Gemini SSE)"]
    C3 --> C4["Stage 4: Deterministic Output Validation & Rupee/Policy Guard"]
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

## 3. Key Technical Decisions & Safeguards

| Area | Decision | Why This Works Best |
| :--- | :--- | :--- |
| **Knowledge Base** | **Typed JSON + Section Markdown** (no Vector DB) | The KB is 17 pages (`~30 KB`) where fees, GST, weekly tables, and alumni quotes belong together. Deterministic section loading preserves table integrity, adds `0ms` retrieval overhead, and avoids `$0` embedding costs. |
| **Streaming & Caching** | **SSE Streaming + Permanent Content-Hashed Cache** | Stage 3 streams tokens live (`generateContentStream()`); Stage 4 validates at stream end (`replace` event if blocked). Context-free FAQs use an L1 memory + L2 Supabase cache auto-versioned by hashing KB/prompt files. |
| **Grounding Guard** | **Deterministic Output Validation & Policy Enforcement** | Validates abstentions (separating Alumnx gaps from off-topic asks without exposing `"Knowledge Base"` jargon), verifies `₹` amounts against retrieved context, blocks dummy claims, and enforces the non-guarantee policy. |
| **Job Ranking** | **Transparent 100-Point Scoring + LLM Rationale** | Combines parallel MCP calls (`search_jobs_by_resume` + `search_jobs_by_keyword`), deduplicates locations and listings, scores deterministically (**Skills 40%, Experience 25%, Role 20%, Education 15%**), and explains matched vs. missing skills with canonical Apply URLs. |
| **Security & Privacy** | **Role-Based Auth + In-Memory Resume Processing** | `scrypt` passwords (8+ char rule with letter & number), `HttpOnly`/`SameSite=Lax`/`Secure` signed cookies, IP+email auth rate limits, `403` Admin guard on `/analytics`, PDF/DOCX magic-byte signature validation (`<= 4 MB`), no raw resume storage, and chat/profile deletion (`DELETE /api/conversations`). |
| **Hosting & Cost** | **Next.js on Vercel + Supabase HTTPS + Gemini 3.1 Flash-Lite** | Serverless deployment (`maxDuration = 60`), bounded `8s × 3` retries (`3.1-flash-lite` → `3.5-flash-lite` → `flash-lite-latest`), global daily cap (`600/day`), `after()` non-blocking telemetry, and per-attempt estimated USD tracking (`PRICING_VERSION`). |
