/**
 * Serves private conversation lists, thread history (GET /api/conversations),
 * and soft-delete with PII scrubbing (DELETE /api/conversations) while
 * keeping historical analytics and LLM cost logs accurate.
 */

import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  findActiveConversation,
  getSupabaseAdmin,
  listActiveConversations,
  softDeleteConversation,
} from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
      const conversation = await findActiveConversation(conversationId, visitorId);
      if (!conversation) {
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

      return NextResponse.json(
        { conversation, messages: messages ?? [] },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    const conversations = await listActiveConversations(visitorId);
    return NextResponse.json(
      { conversations },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err) {
    console.error("Error in GET /api/conversations:", err);
    return NextResponse.json({ error: "Failed to load conversations." }, { status: 500 });
  }
}

/** Soft-deletes a conversation from the user's view and clears saved resume PII. */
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

    await softDeleteConversation(conversationId, user.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Error in DELETE /api/conversations:", err);
    return NextResponse.json({ error: "Failed to delete conversation." }, { status: 500 });
  }
}
