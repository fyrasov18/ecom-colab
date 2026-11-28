import { NextResponse } from "next/server";
import { z } from "zod";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import {
  deleteChatMessagePermanent,
  togglePinChatMessage,
} from "@/modules/chat/service";

const pinSchema = z.object({
  pin: z.boolean(),
});

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireChatActor();
    const { id } = await context.params;
    const res = await deleteChatMessagePermanent(actor, id);
    return NextResponse.json(res);
  } catch (err) {
    return handleChatRouteError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireChatActor();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = pinSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Paramètre d'épinglage invalide." }, { status: 400 });
    }
    const updated = await togglePinChatMessage(actor, id, parsed.data.pin);
    return NextResponse.json({ ok: true, message: updated });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
