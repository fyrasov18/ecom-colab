import { NextResponse } from "next/server";
import { z } from "zod";
import { requireChatActor } from "@/modules/chat/auth";
import { handleChatRouteError } from "@/modules/chat/http";
import {
  createSpecializedGroup,
  getOrCreatePrivateConversation,
  listConversationsForActor,
  listEligibleChatContacts,
} from "@/modules/chat/service";

const createConversationSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("PRIVATE"),
    targetUserId: z.string().min(1),
  }),
  z.object({
    kind: z.literal("GROUP"),
    name: z.string().trim().min(2).max(80),
    category: z.enum(["PERFORMANCE_LEVEL", "CAMPAIGN", "PROJECT", "OTHER"]).default("OTHER"),
    performanceLevelId: z.string().optional().nullable(),
    memberUserIds: z.array(z.string().min(1)).default([]),
  }),
]);

export async function GET(request: Request) {
  try {
    const actor = await requireChatActor();
    const summaryOnly = new URL(request.url).searchParams.get("summary") === "1";

    if (summaryOnly) {
      const conversations = await listConversationsForActor(actor);
      const totalUnread = conversations.reduce((acc, c) => acc + c.unreadCount, 0);
      return NextResponse.json({ totalUnread });
    }

    const [conversations, contacts] = await Promise.all([
      listConversationsForActor(actor),
      listEligibleChatContacts(actor),
    ]);
    const totalUnread = conversations.reduce((acc, c) => acc + c.unreadCount, 0);
    return NextResponse.json({
      actor: {
        userId: actor.userId,
        isAdmin: actor.isAdmin,
        displayName: actor.displayName,
      },
      totalUnread,
      conversations,
      contacts,
    });
  } catch (err) {
    return handleChatRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireChatActor();
    const body = await request.json();
    const parsed = createConversationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Paramètres de conversation invalides." }, { status: 400 });
    }

    if (parsed.data.kind === "PRIVATE") {
      const id = await getOrCreatePrivateConversation(actor, parsed.data.targetUserId);
      return NextResponse.json({ ok: true, id });
    }

    const group = await createSpecializedGroup(actor, {
      name: parsed.data.name,
      category: parsed.data.category,
      performanceLevelId: parsed.data.performanceLevelId ?? null,
      memberUserIds: parsed.data.memberUserIds,
    });
    return NextResponse.json({ ok: true, id: group.id, name: group.name });
  } catch (err) {
    return handleChatRouteError(err);
  }
}
