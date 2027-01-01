/**
 * Connects securely to the participant's Alumnx Jobs MCP server (ALUMNX_MCP_URL).
 * Only "search_jobs_by_resume" and "search_jobs_by_keyword" are permitted;
 * "post_job" is blocked at the tool-allowlist level.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildCacheKey, getCachedPayload, setCachedPayload } from "@/lib/cache";
import { normalizeMcpJobs, type RawPortalJob } from "@/lib/mcp/jobNormalizer";

export type { RawPortalJob } from "@/lib/mcp/jobNormalizer";

const ALLOWED_MCP_TOOLS = new Set(["search_jobs_by_resume", "search_jobs_by_keyword"]);
const MCP_CONNECT_TIMEOUT_MS = 8_000;
const MCP_CALL_TIMEOUT_MS = 10_000;

interface McpToolInfo {
  name: string;
  inputSchema?: {
    properties?: Record<string, { type?: string }>;
    required?: string[];
  };
}

/** Races an async MCP step against a fixed timeout so stalled sockets never hang requests. */
async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout (${ms}ms)`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Opens an MCP session (Streamable HTTP with SSE fallback) and exposes only allowed tools. */
async function withAlumnxMcpClient<T>(
  fn: (client: Client, tools: McpToolInfo[]) => Promise<T>
): Promise<T> {
  const mcpUrl = process.env.ALUMNX_MCP_URL;
  if (!mcpUrl) {
    throw new Error("Missing ALUMNX_MCP_URL environment variable.");
  }

  const targetUrl = new URL(mcpUrl);
  const client = new Client({ name: "alumnx-fde-agent", version: "1.0.0" });

  try {
    await withTimeout(
      client.connect(new StreamableHTTPClientTransport(targetUrl)),
      MCP_CONNECT_TIMEOUT_MS,
      "MCP HTTP connection"
    );
  } catch {
    await withTimeout(
      client.connect(new SSEClientTransport(targetUrl)),
      MCP_CONNECT_TIMEOUT_MS,
      "MCP SSE connection"
    );
  }

  try {
    const listed = await withTimeout(client.listTools(), MCP_CONNECT_TIMEOUT_MS, "MCP listTools");
    const safeTools = (listed.tools ?? []).filter((t) =>
      ALLOWED_MCP_TOOLS.has(t.name)
    ) as McpToolInfo[];

    return await fn(client, safeTools);
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Picks the exact schema field name expected by the remote MCP tool. */
function buildToolArguments(
  tool: McpToolInfo | undefined,
  preferredKeys: string[],
  value: string
): Record<string, unknown> {
  const availableKeys = Object.keys(tool?.inputSchema?.properties ?? {});
  for (const candidate of preferredKeys) {
    if (availableKeys.includes(candidate)) return { [candidate]: value };
  }
  return availableKeys.length > 0 ? { [availableKeys[0]]: value } : { [preferredKeys[0]]: value };
}

async function invokeAllowedTool(
  client: Client,
  tools: McpToolInfo[],
  toolName: "search_jobs_by_resume" | "search_jobs_by_keyword",
  preferredKeys: string[],
  value: string
): Promise<RawPortalJob[]> {
  const tool = tools.find((t) => t.name === toolName);
  if (!tool) {
    throw new Error(`${toolName} tool is not available on this MCP server.`);
  }
  const args = buildToolArguments(tool, preferredKeys, value);
  const result = await withTimeout(
    client.callTool({ name: toolName, arguments: args }),
    MCP_CALL_TIMEOUT_MS,
    `MCP ${toolName}`
  );
  return normalizeMcpJobs(result);
}

/** Runs resume and keyword searches in parallel over one shared MCP session. */
export async function searchJobsBatchMcp(
  resumeText: string,
  keywords: string[]
): Promise<{ jobs: RawPortalJob[]; persistKeywordCaches: () => Promise<void> }> {
  const cleanKeywords = Array.from(
    new Set(keywords.map((kw) => kw.trim().slice(0, 80)).filter(Boolean))
  );

  const cachedResults = await Promise.all(
    cleanKeywords.map(async (kw) => {
      const cacheKey = buildCacheKey("mcp_kw", kw);
      const cached = await getCachedPayload<RawPortalJob[]>(cacheKey);
      return { kw, cacheKey, cached };
    })
  );

  const allJobs: RawPortalJob[] = [];
  const uncached: Array<{ kw: string; cacheKey: string }> = [];
  for (const item of cachedResults) {
    if (item.cached) allJobs.push(...item.cached);
    else uncached.push({ kw: item.kw, cacheKey: item.cacheKey });
  }

  const pendingWrites: Array<{ cacheKey: string; jobs: RawPortalJob[] }> = [];

  await withAlumnxMcpClient(async (client, tools) => {
    const resumeCall = invokeAllowedTool(
      client,
      tools,
      "search_jobs_by_resume",
      ["resume", "resume_text", "resumeText", "skills", "query", "text"],
      resumeText.slice(0, 6000)
    );

    const keywordCalls = uncached.map((u) =>
      invokeAllowedTool(
        client,
        tools,
        "search_jobs_by_keyword",
        ["keyword", "keywords", "query", "search", "term"],
        u.kw
      )
    );

    const settled = await Promise.allSettled([resumeCall, ...keywordCalls]);
    if (settled[0]?.status === "fulfilled") {
      allJobs.push(...settled[0].value);
    }

    uncached.forEach((u, idx) => {
      const outcome = settled[idx + 1];
      if (outcome?.status === "fulfilled") {
        allJobs.push(...outcome.value);
        if (outcome.value.length > 0) {
          pendingWrites.push({ cacheKey: u.cacheKey, jobs: outcome.value });
        }
      }
    });
  });

  const persistKeywordCaches = async () => {
    await Promise.all(
      pendingWrites.map((w) =>
        setCachedPayload({
          cacheKey: w.cacheKey,
          cacheType: "mcp_keyword",
          payload: w.jobs,
          ttlMinutes: 15,
        })
      )
    );
  };

  return { jobs: allJobs, persistKeywordCaches };
}

/** Searches Alumnx Jobs by keyword using a short 15-minute L1+L2 cache. */
export async function searchJobsByKeywordMcp(keyword: string): Promise<RawPortalJob[]> {
  const cleanKw = keyword.trim().slice(0, 80);
  const cacheKey = buildCacheKey("mcp_kw", cleanKw);
  const cached = await getCachedPayload<RawPortalJob[]>(cacheKey);
  if (cached) return cached;

  const jobs = await withAlumnxMcpClient((client, tools) =>
    invokeAllowedTool(
      client,
      tools,
      "search_jobs_by_keyword",
      ["keyword", "keywords", "query", "search", "term"],
      cleanKw
    )
  );

  if (jobs.length > 0) {
    await setCachedPayload({
      cacheKey,
      cacheType: "mcp_keyword",
      payload: jobs,
      ttlMinutes: 15,
    });
  }

  return jobs;
}
