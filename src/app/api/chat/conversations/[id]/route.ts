import { NextResponse } from "next/server";
import { z } from "zod";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import {
  deleteConversationPermanent,
  updateSpecializedGroup,
} from "@/modules/chat/service";

const updateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  isDisabled: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireChatActor();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Données invalides." }, { status: 400 });
    }
    const updated = await updateSpecializedGroup(actor, id, parsed.data);
    return NextResponse.json({ ok: true, group: updated });
  } catch (err) {
    return handleChatRouteError(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireChatActor();
    const { id } = await context.params;
    await deleteConversationPermanent(actor, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
