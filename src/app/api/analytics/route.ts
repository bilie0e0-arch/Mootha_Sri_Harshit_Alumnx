/**
 * Admin-only Analytics endpoint (GET /api/analytics) supporting:
 *   - Default "This Month" (IST calendar month starting from 0 on the 1st)
 *   - Any historical calendar month (?range=month&month=YYYY-MM)
 *   - Last 7 Days (?range=7d) and All Time (?range=all)
 */

import { NextResponse } from "next/server";
import { buildAnalyticsSummary } from "@/lib/analytics/aggregator";
import { getSessionUser } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const IST_MONTH_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
});

/** Returns an IST YYYY-MM key for a Date or ISO timestamp. */
function toIstMonthKey(input: Date | string): string {
  try {
    return IST_MONTH_FORMATTER.format(typeof input === "string" ? new Date(input) : input).slice(0, 7);
  } catch {
    return "2027-01";
  }
}

/** Converts a YYYY-MM string into [startIso, endIso) boundaries in IST (+05:30). */
function getMonthWindow(requestedMonth: string | null, fallbackMonth: string) {
  const validMonth =
    requestedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth)
      ? requestedMonth
      : fallbackMonth;

  const [yearStr, monthStr] = validMonth.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  const startIso = new Date(`${yearStr}-${monthStr}-01T00:00:00+05:30`).toISOString();
  const endIso = new Date(
    `${nextYear}-${String(nextMonth).padStart(2, "0")}-01T00:00:00+05:30`
  ).toISOString();

  return { monthKey: validMonth, startIso, endIso };
}

/** Builds a reverse-chronological list of YYYY-MM keys from earliest activity to now. */
function buildAvailableMonths(earliestIso: string | null, currentMonth: string): string[] {
  const startMonth = earliestIso ? toIstMonthKey(earliestIso) : currentMonth;
  const [startY, startM] = startMonth.split("-").map(Number);
  const [endY, endM] = currentMonth.split("-").map(Number);

  const months: string[] = [];
  let y = endY;
  let m = endM;

  while ((y > startY || (y === startY && m >= startM)) && months.length < 24) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }

  return months.length > 0 ? months : [currentMonth];
}

/** Fetches period-scoped Supabase rows and returns aggregated dashboard metrics. */
export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (user.role !== "admin") {
      return NextResponse.json(
        { error: "Admin access only. Regular users cannot view organization analytics." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const rangeParam = searchParams.get("range");
    const daysParam = searchParams.get("days");
    const currentMonth = toIstMonthKey(new Date());

    let range: "month" | "7d" | "all" = "month";
    if (rangeParam === "7d" || daysParam === "7") range = "7d";
    else if (rangeParam === "all" || daysParam === "365") range = "all";

    let selectedMonth = currentMonth;
    let startIso = new Date(0).toISOString();
    let endIso: string | null = null;

    if (range === "month") {
      const win = getMonthWindow(searchParams.get("month"), currentMonth);
      selectedMonth = win.monthKey;
      startIso = win.startIso;
      endIso = win.endIso;
    } else if (range === "7d") {
      startIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    }

    const supabase = getSupabaseAdmin();

    let msgQuery = supabase
      .from("messages")
      .select("*")
      .gte("created_at", startIso)
      .order("created_at", { ascending: true })
      .limit(5000);
    let logQuery = supabase
      .from("llm_usage_logs")
      .select("*")
      .gte("created_at", startIso)
      .order("created_at", { ascending: true })
      .limit(10000);

    if (endIso) {
      msgQuery = msgQuery.lt("created_at", endIso);
      logQuery = logQuery.lt("created_at", endIso);
    }

    const [msgRes, logRes, earliestMsgRes] = await Promise.all([
      msgQuery,
      logQuery,
      supabase
        .from("messages")
        .select("created_at")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);

    if (msgRes.error) throw new Error(msgRes.error.message);
    if (logRes.error) throw new Error(logRes.error.message);

    const messages = msgRes.data ?? [];
    const logs = logRes.data ?? [];

    // Fetch exact conversations active inside this window by message/log IDs
    const activeConvIds = Array.from(
      new Set([
        ...messages.map((m) => String(m.conversation_id)),
        ...logs.map((l) => String(l.conversation_id)),
      ].filter(Boolean))
    );

    let conversations: Array<Record<string, unknown>> = [];
    if (activeConvIds.length > 0) {
      const { data: convRows, error: convErr } = await supabase
        .from("conversations")
        .select("*")
        .in("id", activeConvIds.slice(0, 1000))
        .order("updated_at", { ascending: false });
      if (convErr) throw new Error(convErr.message);
      conversations = convRows ?? [];
    }

    const summary = buildAnalyticsSummary({ conversations, messages, logs });
    const availableMonths = buildAvailableMonths(
      earliestMsgRes.data?.created_at ? String(earliestMsgRes.data.created_at) : null,
      currentMonth
    );

    return NextResponse.json(
      {
        ...summary,
        period: {
          range,
          month: selectedMonth,
          currentMonth,
          availableMonths,
        },
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err) {
    console.error("Error in GET /api/analytics:", err);
    return NextResponse.json({ error: "Failed to load analytics data." }, { status: 500 });
  }
}
