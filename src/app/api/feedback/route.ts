/**
 * What this file does:
 * Saves explicit user feedback (Happy, Neutral, or Not happy) on any assistant
 * response via POST /api/feedback.
 *
 * IMPORTANT RULE:
 * Human feedback is stored in its own column ("human_feedback") and updates
 * the conversation's sentiment_source to "human_provided"—never overwriting
 * or erasing "ai_sentiment".
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

const FeedbackSchema = z.object({
  conversationId: z.string().uuid(),
  messageId: z.string().uuid(),
  feedback: z.enum(["happy", "neutral", "not_happy"]),
});

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }

    const body = await req.json();
    const parsed = FeedbackSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid feedback payload." }, { status: 400 });
    }

    const visitorId = user.id;
    const { conversationId, messageId, feedback } = parsed.data;
    const supabase = getSupabaseAdmin();

    // Confirm this conversation belongs to the requesting visitor
    const { data: conv, error: convErr } = await supabase
      .from("conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("visitor_id", visitorId)
      .single();

    if (convErr || !conv) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }

    // Save the user's explicit rating on the specific message
    const { error: msgErr } = await supabase
      .from("messages")
      .update({ human_feedback: feedback })
      .eq("id", messageId)
      .eq("conversation_id", conversationId);

    if (msgErr) {
      throw new Error(msgErr.message);
    }

    // Mark the conversation's latest sentiment as human_provided
    const { error: convUpdateErr } = await supabase
      .from("conversations")
      .update({
        final_sentiment: feedback,
        sentiment_source: "human_provided",
        updated_at: new Date().toISOString(),
      })
      .eq("id", conversationId);

    if (convUpdateErr) {
      throw new Error(convUpdateErr.message);
    }

    return NextResponse.json({ ok: true, feedback, source: "human_provided" });
  } catch (err) {
    console.error("Error in POST /api/feedback:", err);
    return NextResponse.json({ error: "Failed to save feedback." }, { status: 500 });
  }
}
