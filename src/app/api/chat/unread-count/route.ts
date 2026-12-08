import { NextResponse } from "next/server";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import { listConversationsForActor } from "@/modules/chat/service";

/**
 * Lightweight unread-count endpoint for the closed FloatingChatWidget poll.
 * Same auth and access checks as GET /api/chat/conversations, without
 * loading eligible contacts or returning full conversation payloads.
 */
export async function GET() {
  try {
    const actor = await requireChatActor();
    const conversations = await listConversationsForActor(actor);
    const totalUnread = conversations.reduce((acc, c) => acc + c.unreadCount, 0);
    return NextResponse.json({ totalUnread });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
