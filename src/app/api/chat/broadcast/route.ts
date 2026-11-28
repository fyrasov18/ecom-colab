import { NextResponse } from "next/server";
import { z } from "zod";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import { sendDirectChatBroadcast } from "@/modules/chat/service";

const broadcastSchema = z.object({
  content: z.string(),
  targetPartnerUserIds: z.array(z.string().min(1)).optional(),
  allActivePartners: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireChatActor();
    const body = await request.json();
    const parsed = broadcastSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Paramètres de diffusion invalides." }, { status: 400 });
    }
    const res = await sendDirectChatBroadcast(actor, parsed.data);
    return NextResponse.json(res);
  } catch (err) {
    return handleChatRouteError(err);
  }
}
