/**
 * What this file does:
 * Lets the WhatsApp sidebar load all past conversations for a visitor across sessions
 * (GET /api/conversations?visitorId=...) or load full message history for one thread
 * (GET /api/conversations?visitorId=...&conversationId=...).
 */

import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const visitorId = searchParams.get("visitorId");
    const conversationId = searchParams.get("conversationId");

    if (!visitorId) {
      return NextResponse.json({ error: "visitorId is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();

    if (conversationId) {
      const { data: conversation, error: convErr } = await supabase
        .from("conversations")
        .select("*")
        .eq("id", conversationId)
        .eq("visitor_id", visitorId)
        .single();

      if (convErr || !conversation) {
        return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
      }

      const { data: messages, error: msgErr } = await supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });

      if (msgErr) {
        throw new Error(msgErr.message);
      }

      return NextResponse.json({ conversation, messages: messages ?? [] });
    }

    const { data: conversations, error } = await supabase
      .from("conversations")
      .select("*")
      .eq("visitor_id", visitorId)
      .order("updated_at", { ascending: false })
      .limit(50);

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ conversations: conversations ?? [] });
  } catch (err) {
    console.error("Error in GET /api/conversations:", err);
    return NextResponse.json({ error: "Failed to load conversations." }, { status: 500 });
  }
}
