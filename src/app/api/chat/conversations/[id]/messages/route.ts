import { NextResponse } from "next/server";
import { z } from "zod";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import {
  listConversationMessages,
  sendChatMessage,
} from "@/modules/chat/service";

const sendSchema = z.object({
  content: z.string(),
  replyToId: z.string().optional().nullable(),
  mentionedUserIds: z.array(z.string().min(1)).optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireChatActor();
    const { id } = await context.params;
    const url = new URL(request.url);
    const after = url.searchParams.get("after");
    const before = url.searchParams.get("before");
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam ? Number(limitParam) : undefined;

    const data = await listConversationMessages(actor, id, { after, before, limit });
    return NextResponse.json(data);
  } catch (err) {
    return handleChatRouteError(err);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireChatActor();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = sendSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Format de message invalide." }, { status: 400 });
    }

    const message = await sendChatMessage(actor, id, parsed.data);
    return NextResponse.json({ ok: true, message });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
