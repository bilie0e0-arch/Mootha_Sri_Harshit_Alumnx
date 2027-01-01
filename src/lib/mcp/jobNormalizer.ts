/**
 * Converts raw JSON or markdown job payloads returned by the Alumnx Jobs MCP
 * server into clean, deduplication-ready RawPortalJob records.
 */

export interface RawPortalJob {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  description: string;
  skills: string[];
}

/** Deduplicates comma- or pipe-separated location segments (e.g. "India, India"). */
export function cleanLocation(raw: string): string {
  const parts = raw
    .split(/[|,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(part);
    }
  }
  return unique.join(", ");
}

function parseJsonJobs(textPayload: string): RawPortalJob[] | null {
  try {
    const parsed = JSON.parse(textPayload) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { jobs?: unknown[] })?.jobs)
        ? (parsed as { jobs: unknown[] }).jobs
        : Array.isArray((parsed as { results?: unknown[] })?.results)
          ? (parsed as { results: unknown[] }).results
          : [];

    if (list.length === 0) return null;

    return list
      .map((item, idx) => {
        const obj = item as Record<string, unknown>;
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
          location: cleanLocation(String(obj.location ?? obj.work_mode ?? "Remote / India")) || "Remote / India",
          url: String(obj.url ?? obj.link ?? obj.job_url ?? obj.apply_url ?? "https://alumnx.com/jobs"),
          description: String(obj.description ?? obj.summary ?? ""),
          skills,
        };
      })
      .filter((j) => Boolean(j.title));
  } catch {
    return null;
  }
}

/** Parses structured MCP text responses (numbered markdown blocks or fallback links). */
export function normalizeMcpJobs(rawResult: unknown): RawPortalJob[] {
  const contentBlocks =
    (rawResult as { content?: Array<{ type?: string; text?: string }> })?.content ?? [];
  const textPayload = contentBlocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text ?? "")
    .join("\n")
    .trim();

  if (!textPayload) return [];

  const jsonJobs = parseJsonJobs(textPayload);
  if (jsonJobs) return jsonJobs;

  // Standard numbered format returned by Alumnx MCP server
  const blocks = textPayload
    .split(/\n(?=\d+\.\s+)/)
    .map((b) => b.trim())
    .filter((b) => /^\d+\.\s+/.test(b));

  if (blocks.length > 0) {
    return blocks.slice(0, 12).map((block, idx) => {
      const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const headerLine = lines[0]?.replace(/^\d+\.\s*/, "").replace(/\*\*/g, "").trim() || "Job Opportunity";

      const atSplit = headerLine.match(/^(.+?)\s+at\s+([^|]+)$/i);
      const title = atSplit ? atSplit[1].trim() : headerLine;
      const parsedCompany = atSplit ? atSplit[2].trim() : null;

      const url = block.match(/https?:\/\/[^\s)]+/)?.[0] ?? "https://alumnx.com/jobs";
      const idSlug = url.split("/").filter(Boolean).pop() ?? `mcp-${idx + 1}`;
      const modeText = block.match(/Mode:\s*([^|\n]+)/i)?.[1]?.trim();
      const expText = block.match(/Experience:\s*([^|\n]+)/i)?.[1]?.trim();
      const locRaw = block.match(/Location:\s*(.+?)(?=\s*\|\s*(?:Experience|Skills|Mode):|\n|$)/i)?.[1];
      const locText = locRaw ? cleanLocation(locRaw) : "";
      const skillsRaw = block.match(/Skills:\s*([^\n]+)/i)?.[1];
      const skills = skillsRaw ? skillsRaw.split(",").map((s) => s.trim()).filter(Boolean) : [];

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

  // Generic fallback for unexpected plain-text responses
  const urlMatches = textPayload.match(/https?:\/\/[^\s)]+/g) ?? [];
  return textPayload
    .split(/\n{2,}/)
    .filter((b) => b.trim().length > 10)
    .slice(0, 10)
    .map((block, idx) => {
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
