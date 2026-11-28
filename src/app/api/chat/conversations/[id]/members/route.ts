import { NextResponse } from "next/server";
import { z } from "zod";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import { updateGroupMembers } from "@/modules/chat/service";

const membersSchema = z.object({
  addUserIds: z.array(z.string().min(1)).optional(),
  removeUserIds: z.array(z.string().min(1)).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireChatActor();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = membersSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Liste de membres invalide." }, { status: 400 });
    }
    await updateGroupMembers(actor, id, parsed.data);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
