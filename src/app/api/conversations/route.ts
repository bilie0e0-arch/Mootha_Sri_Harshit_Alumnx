/**
 * What this file does:
 * Lets the WhatsApp sidebar load all past conversations belonging ONLY to the
 * currently signed-in user (GET /api/conversations) or load one thread's messages
 * (GET /api/conversations?conversationId=...).
 */

import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const visitorId = user.id;
    const conversationId = searchParams.get("conversationId");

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

/**
 * Deletes a single conversation (plus its messages, logs, and saved resume profile)
 * owned by the currently signed-in user.
 */
export async function DELETE(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const conversationId = searchParams.get("conversationId");
    if (!conversationId) {
      return NextResponse.json({ error: "conversationId is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("conversations")
      .delete()
      .eq("id", conversationId)
      .eq("visitor_id", user.id);

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Error in DELETE /api/conversations:", err);
    return NextResponse.json({ error: "Failed to delete conversation." }, { status: 500 });
  }
}
