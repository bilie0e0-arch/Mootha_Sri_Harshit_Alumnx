/**
 * What this file does:
 * Safely connects our Next.js backend to the participant's personal Alumnx Jobs
 * MCP server (stored strictly in ALUMNX_MCP_URL).
 *
 * SECURITY RULE:
 * Only "search_jobs_by_resume" and "search_jobs_by_keyword" are allowed.
 * "post_job" is explicitly blocked so the agent can never post real listings.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { buildCacheKey, getCachedPayload, setCachedPayload } from "@/lib/cache";

export interface RawPortalJob {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  description: string;
  skills: string[];
}

// Strict allowlist: post_job is intentionally absent and can never be called
const ALLOWED_MCP_TOOLS = new Set(["search_jobs_by_resume", "search_jobs_by_keyword"]);
const MCP_TIMEOUT_MS = 12_000;

interface McpToolInfo {
  name: string;
  inputSchema?: {
    properties?: Record<string, { type?: string }>;
    required?: string[];
  };
}

/**
 * Connects to the Alumnx MCP server (trying Streamable HTTP first, then SSE)
 * and runs the provided callback with an active client, closing cleanly afterwards.
 */
async function withAlumnxMcpClient<T>(
  fn: (client: Client, tools: McpToolInfo[]) => Promise<T>
): Promise<T> {
  const mcpUrl = process.env.ALUMNX_MCP_URL;
  if (!mcpUrl) {
    throw new Error("Missing ALUMNX_MCP_URL environment variable.");
  }

  const targetUrl = new URL(mcpUrl);
  const client = new Client({
    name: "alumnx-fde-agent",
    version: "1.0.0",
  });

  // Try Streamable HTTP transport first; fall back to SSE if the server expects SSE
  let connected = false;
  try {
    const httpTransport = new StreamableHTTPClientTransport(targetUrl);
    await Promise.race([
      client.connect(httpTransport),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("MCP HTTP connection timeout")), MCP_TIMEOUT_MS)
      ),
    ]);
    connected = true;
  } catch {
    const sseTransport = new SSEClientTransport(targetUrl);
    await Promise.race([
      client.connect(sseTransport),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("MCP SSE connection timeout")), MCP_TIMEOUT_MS)
      ),
    ]);
    connected = true;
  }

  if (!connected) {
    throw new Error("Could not connect to Alumnx Jobs MCP server.");
  }

  try {
    const listed = await client.listTools();
    const safeTools = (listed.tools ?? []).filter((t) =>
      ALLOWED_MCP_TOOLS.has(t.name)
    ) as McpToolInfo[];

    return await fn(client, safeTools);
  } finally {
    await client.close().catch(() => undefined);
  }
}

/**
 * Picks the exact input property name expected by the remote MCP tool schema
 * (e.g. "keyword", "query", "resume_text", or "resume") so we adapt cleanly.
 */
function buildToolArguments(
  tool: McpToolInfo | undefined,
  preferredKeys: string[],
  value: string
): Record<string, unknown> {
  const props = tool?.inputSchema?.properties ?? {};
  const availableKeys = Object.keys(props);

  for (const candidate of preferredKeys) {
    if (availableKeys.includes(candidate)) {
      return { [candidate]: value };
    }
  }

  if (availableKeys.length > 0) {
    return { [availableKeys[0]]: value };
  }

  return { [preferredKeys[0]]: value };
}

/**
 * Converts whatever JSON or text shape the MCP tool returns into clean RawPortalJob items.
 */
function normalizeMcpJobs(rawResult: unknown): RawPortalJob[] {
  const contentBlocks =
    (rawResult as { content?: Array<{ type?: string; text?: string }> })?.content ?? [];
  const textPayload = contentBlocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text ?? "")
    .join("\n")
    .trim();

  if (!textPayload) return [];

  // Attempt 1: Server returned JSON directly (array or { jobs: [...] })
  try {
    const parsed = JSON.parse(textPayload) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { jobs?: unknown[] })?.jobs)
        ? (parsed as { jobs: unknown[] }).jobs
        : Array.isArray((parsed as { results?: unknown[] })?.results)
          ? (parsed as { results: unknown[] }).results
          : [];

    if (list.length > 0) {
      return list
        .map((item, idx) => {
          const obj = item as Record<string, unknown>;
          const url = String(
            obj.url ?? obj.link ?? obj.job_url ?? obj.apply_url ?? "https://alumnx.com/jobs"
          );
          const skillsRaw = obj.skills ?? obj.tags ?? obj.required_skills ?? [];
          const skills = Array.isArray(skillsRaw)
            ? skillsRaw.map((s) => String(s))
            : typeof skillsRaw === "string"
              ? skillsRaw.split(",").map((s) => s.trim()).filter(Boolean)
              : [];

          return {
            id: String(obj.id ?? obj.job_id ?? `job-${idx + 1}`),
            title: String(obj.title ?? obj.role ?? obj.job_title ?? "Untitled Role"),
            company: String(obj.company ?? obj.company_name ?? obj.organization ?? "Alumnx Partner"),
            location: String(obj.location ?? obj.work_mode ?? "Remote / India"),
            url,
            description: String(obj.description ?? obj.summary ?? ""),
            skills,
          };
        })
        .filter((j) => Boolean(j.title));
    }
  } catch {
    // Fall through to text extraction if response is formatted prose/markdown
  }

  // Attempt 2: Parse Alumnx MCP formatted numbered blocks:
  // "1. **Role Title**\n   Mode: ... | Location: ... | Experience: ...\n   Apply: https://..."
  const blocks = textPayload
    .split(/\n(?=\d+\.\s+)/)
    .map((b) => b.trim())
    .filter((b) => /^\d+\.\s+/.test(b));

  if (blocks.length > 0) {
    return blocks.slice(0, 12).map((block, idx) => {
      const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const headerLine = lines[0]?.replace(/^\d+\.\s*/, "").replace(/\*\*/g, "").trim() || "Job Opportunity";

      // search_jobs_by_resume often formats title as "Role at Company"
      const atSplit = headerLine.match(/^(.+?)\s+at\s+([^|]+)$/i);
      const title = atSplit ? atSplit[1].trim() : headerLine;
      const parsedCompany = atSplit ? atSplit[2].trim() : null;

      const urlMatch = block.match(/https?:\/\/[^\s)]+/);
      const url = urlMatch?.[0] ?? "https://alumnx.com/jobs";
      const idSlug = url.split("/").filter(Boolean).pop() ?? `mcp-${idx + 1}`;

      const modeMatch = block.match(/Mode:\s*([^|\n]+)/i);
      const expMatch = block.match(/Experience:\s*([^|\n]+)/i);
      const locMatch = block.match(/Location:\s*(.+?)(?=\s*\|\s*(?:Experience|Skills|Mode):|\n|$)/i);
      const skillsMatch = block.match(/Skills:\s*([^\n]+)/i);

      const modeText = modeMatch?.[1]?.trim();
      const expText = expMatch?.[1]?.trim();
      const locText = locMatch?.[1]
        ?.split("|")
        .map((s) => s.trim())
        .filter(Boolean)
        .filter((v, i, arr) => arr.indexOf(v) === i)
        .join(", ");

      const skills = skillsMatch?.[1]
        ? skillsMatch[1]
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

      const companyDisplay = parsedCompany
        ? expText
          ? `${parsedCompany} · Exp: ${expText}`
          : parsedCompany
        : expText
          ? `Alumnx Jobs · Exp: ${expText}`
          : "Alumnx Jobs Portal";

      const locationSummary = [locText, modeText ? `(${modeText})` : null]
        .filter(Boolean)
        .join(" ");

      return {
        id: idSlug,
        title,
        company: companyDisplay,
        location: locationSummary || "See job details",
        url,
        description: block.replace(/\*\*/g, ""),
        skills,
      };
    });
  }

  // Attempt 3: Generic fallback if another text layout is ever returned
  const urlMatches = textPayload.match(/https?:\/\/[^\s)]+/g) ?? [];
  const genericBlocks = textPayload.split(/\n{2,}/).filter((b) => b.trim().length > 10);

  return genericBlocks.slice(0, 10).map((block, idx) => {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const urlInBlock = block.match(/https?:\/\/[^\s)]+/)?.[0] ?? urlMatches[idx] ?? "https://alumnx.com/jobs";
    return {
      id: `text-job-${idx + 1}`,
      title: lines[0]?.replace(/^[-*\d.]+\s*/, "").replace(/\*\*/g, "").slice(0, 80) || "Job Opportunity",
      company: "Alumnx Jobs Portal",
      location: "See job details",
      url: urlInBlock,
      description: block.slice(0, 500),
      skills: [],
    };
  });
}

/**
 * Calls the allowed MCP tool "search_jobs_by_resume".
 */
export async function searchJobsByResumeMcp(resumeText: string): Promise<RawPortalJob[]> {
  return withAlumnxMcpClient(async (client, tools) => {
    const toolName = "search_jobs_by_resume";
    if (!ALLOWED_MCP_TOOLS.has(toolName)) {
      throw new Error("Blocked MCP tool call.");
    }

    const tool = tools.find((t) => t.name === toolName);
    if (!tool) {
      throw new Error("search_jobs_by_resume tool is not available on this MCP server.");
    }

    const args = buildToolArguments(
      tool,
      ["resume", "resume_text", "resumeText", "skills", "query", "text"],
      resumeText.slice(0, 6000)
    );

    const result = await client.callTool({ name: toolName, arguments: args });
    return normalizeMcpJobs(result);
  });
}

/**
 * Calls the allowed MCP tool "search_jobs_by_keyword" with a short search phrase.
 * Caches identical keyword searches for 15 minutes to reduce MCP latency.
 */
export async function searchJobsByKeywordMcp(keyword: string): Promise<RawPortalJob[]> {
  const cleanKw = keyword.trim().slice(0, 80);
  const cacheKey = buildCacheKey("mcp_kw", cleanKw);
  const cached = await getCachedPayload<RawPortalJob[]>(cacheKey);
  if (cached) return cached;

  const jobs = await withAlumnxMcpClient(async (client, tools) => {
    const toolName = "search_jobs_by_keyword";
    if (!ALLOWED_MCP_TOOLS.has(toolName)) {
      throw new Error("Blocked MCP tool call.");
    }

    const tool = tools.find((t) => t.name === toolName);
    if (!tool) {
      throw new Error("search_jobs_by_keyword tool is not available on this MCP server.");
    }

    const args = buildToolArguments(
      tool,
      ["keyword", "keywords", "query", "search", "term"],
      cleanKw
    );

    const result = await client.callTool({ name: toolName, arguments: args });
    return normalizeMcpJobs(result);
  });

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
