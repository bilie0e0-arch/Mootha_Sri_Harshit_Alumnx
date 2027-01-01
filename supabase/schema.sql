-- =============================================================================
-- What this file does:
-- Creates the PostgreSQL tables in Supabase needed for our entire application:
--   1. app_users      -> Stores individual user & admin profiles with hashed passwords
--   2. conversations  -> Stores each chat thread, active resume/context, and cost totals
--   3. messages       -> Stores chat bubbles, job cards, human clicks, and AI mood guesses
--   4. llm_usage_logs -> Stores exact input/output tokens and USD cost for every AI stage
--   5. rate_limits    -> Simple abuse guard so public traffic cannot drain API credits
-- =============================================================================

-- Enable UUID generation if not already active in Supabase
create extension if not exists "pgcrypto";

-- 0. User & Admin profiles (keeps each person's chat history private and protects /analytics)
create table if not exists app_users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text unique not null,
  password_hash text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

-- 1. Conversations table (remembers sessions across page reloads and return visits)
create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  visitor_id text not null,
  title text not null default 'New Conversation',
  -- Saves recently discussed program/topic names so follow-up questions make sense
  active_entities jsonb not null default '[]'::jsonb,
  -- Saves structured skills/roles from the latest uploaded resume in this chat
  active_resume_profile jsonb,
  -- Conversation-level token and cost totals (kept in sync with llm_usage_logs)
  total_input_tokens integer not null default 0,
  total_output_tokens integer not null default 0,
  total_cost_usd numeric(12, 6) not null default 0,
  -- Latest effective sentiment for quick dashboard rollups
  final_sentiment text check (final_sentiment in ('happy', 'neutral', 'not_happy')),
  sentiment_source text check (sentiment_source in ('human_provided', 'ai_evaluated')),
  -- Soft-delete timestamp hides deleted chats from user sidebar while preserving monthly analytics
  deleted_by_user_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table conversations
  add column if not exists deleted_by_user_at timestamptz;

create index if not exists idx_conversations_visitor_updated
  on conversations (visitor_id, updated_at desc);

-- 2. Messages table (every user question, resume upload, job list, and bot reply)
create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  message_type text not null default 'text'
    check (message_type in ('text', 'resume_upload', 'job_recommendations')),
  -- Holds attachment info, ranked job cards, or query-level token breakdown for UI display
  metadata jsonb not null default '{}'::jsonb,
  -- Top-level category (5 dashboard buckets) and detailed sub-intent
  question_category text,
  intent text,
  -- Human feedback and AI-inferred sentiment are NEVER mixed in the same column
  human_feedback text check (human_feedback in ('happy', 'neutral', 'not_happy')),
  ai_sentiment text check (ai_sentiment in ('happy', 'neutral', 'not_happy')),
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_conversation_created
  on messages (conversation_id, created_at asc);

-- 3. Stage-wise LLM usage ledger (tracks every single Gemini call separately)
create table if not exists llm_usage_logs (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  message_id uuid references messages(id) on delete set null,
  stage text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  latency_ms integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_usage_logs_conversation
  on llm_usage_logs (conversation_id, created_at desc);

create index if not exists idx_usage_logs_created
  on llm_usage_logs (created_at desc);

-- 4. Simple per-visitor rate limit table (protects free Gemini credits on live URL)
create table if not exists rate_limits (
  visitor_id text primary key,
  window_start timestamptz not null default now(),
  request_count integer not null default 1
);

-- 5. Short-TTL response & MCP cache (reduces duplicate LLM/MCP costs and speeds up FAQs)
create table if not exists cache_entries (
  cache_key text primary key,
  cache_type text not null,
  payload jsonb not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_cache_entries_expires
  on cache_entries (expires_at);

-- Ensure the server-side service_role key always has full access to all tables
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
