import { NextResponse } from "next/server";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import { markConversationAsRead } from "@/modules/chat/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireChatActor();
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      lastReadMessageId?: string;
    };
    await markConversationAsRead(actor, id, body.lastReadMessageId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
