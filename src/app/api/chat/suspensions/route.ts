import { NextResponse } from "next/server";
import { z } from "zod";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import {
  listActiveChatSuspensions,
  restorePartnerChat,
  suspendPartnerChat,
} from "@/modules/chat/service";

const suspendSchema = z.object({
  targetUserId: z.string().min(1),
  type: z.enum(["TEMPORARY", "PERMANENT"]),
  reason: z.string().max(300).optional(),
  durationHours: z.number().int().min(1).max(24 * 365).optional(),
});

export async function GET() {
  try {
    const actor = await requireChatActor();
    const suspensions = await listActiveChatSuspensions(actor);
    return NextResponse.json({ suspensions });
  } catch (err) {
    return handleChatRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireChatActor();
    const body = await request.json();
    const parsed = suspendSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Paramètres de suspension invalides." }, { status: 400 });
    }
    const suspension = await suspendPartnerChat(actor, parsed.data);
    return NextResponse.json({ ok: true, suspension });
  } catch (err) {
    return handleChatRouteError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireChatActor();
    const url = new URL(request.url);
    const targetUserId = url.searchParams.get("userId")?.trim();
    if (!targetUserId) {
      return NextResponse.json({ error: "Identifiant utilisateur requis." }, { status: 400 });
    }
    await restorePartnerChat(actor, targetUserId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
