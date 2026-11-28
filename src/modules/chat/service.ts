import type { ChatGroupCategory, ChatReportStatus, ChatSuspensionType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { isAdminRole } from "@/lib/roles";
import { notifyMany } from "@/modules/notifications/service";
import {
  ChatError,
  ensureGlobalChatGroup,
  requireChatAdmin,
  type ChatActor,
} from "./auth";
import { validateChatMessageContent } from "./validation";

function formatUserDisplayName(u: {
  firstName: string;
  lastName: string;
  role: string;
  partner?: { displayName: string } | null;
}) {
  if (!isAdminRole(u.role as never) && u.partner?.displayName) {
    return u.partner.displayName;
  }
  return `${u.firstName} ${u.lastName}`.trim() || "Utilisateur";
}

/**
 * Verifies conversation access server-side:
 * - Admins & Super Admins have full visibility over ALL private & group conversations.
 * - Partners can only access conversations where they have an active ChatParticipant row
 *   (and for PRIVATE chats, privatePartnerId === actor.userId).
 */
export async function assertConversationAccess(
  actor: ChatActor,
  conversationId: string,
  opts?: { requireWrite?: boolean },
) {
  const conv = await prisma.chatConversation.findUnique({
    where: { id: conversationId },
    include: {
      participants: {
        where: { isActive: true },
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              role: true,
              status: true,
              partner: { select: { id: true, displayName: true, status: true } },
            },
          },
        },
      },
    },
  });

  if (!conv) {
    throw new ChatError("Conversation introuvable.", 404);
  }

  if (opts?.requireWrite && conv.isDisabled) {
    throw new ChatError(
      "Ce groupe est désactivé (lecture seule). Aucun nouveau message ne peut être envoyé.",
      403,
    );
  }

  if (actor.isAdmin) {
    return conv;
  }

  // Partner authorization
  if (conv.type === "PRIVATE" && conv.privatePartnerId !== actor.userId) {
    throw new ChatError("Accès refusé à cette conversation privée.", 403);
  }

  const isMember = conv.participants.some((p) => p.userId === actor.userId && p.isActive);
  if (!isMember) {
    throw new ChatError("Vous n'avez plus accès à cette conversation.", 403);
  }

  return conv;
}

export async function listConversationsForActor(actor: ChatActor) {
  await ensureGlobalChatGroup(actor);

  const conversations = await prisma.chatConversation.findMany({
    where: actor.isAdmin
      ? {}
      : {
          participants: {
            some: { userId: actor.userId, isActive: true },
          },
        },
    orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
    include: {
      participants: {
        where: { isActive: true },
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              role: true,
              partner: { select: { displayName: true, code: true } },
            },
          },
        },
      },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          content: true,
          senderId: true,
          isBroadcast: true,
          createdAt: true,
        },
      },
    },
  });

  const results = await Promise.all(
    conversations.map(async (conv) => {
      const myParticipant = conv.participants.find((p) => p.userId === actor.userId);
      const lastReadAt = myParticipant?.lastReadAt ?? new Date(0);
      const unreadCount = await prisma.chatMessage.count({
        where: {
          conversationId: conv.id,
          createdAt: { gt: lastReadAt },
          senderId: { not: actor.userId },
        },
      });

      let displayName = conv.name || "Conversation";
      if (conv.type === "PRIVATE") {
        const partnerPart = conv.participants.find((p) => p.userId === conv.privatePartnerId);
        const adminPart = conv.participants.find((p) => p.userId === conv.privateAdminId);

        if (actor.isAdmin) {
          const pName = partnerPart ? formatUserDisplayName(partnerPart.user) : "Partenaire";
          const aName = adminPart ? formatUserDisplayName(adminPart.user) : "Admin";
          displayName =
            conv.privateAdminId === actor.userId ? pName : `${pName} · ${aName}`;
        } else {
          displayName = adminPart ? formatUserDisplayName(adminPart.user) : "Administration";
        }
      }

      const lastMsg = conv.messages[0] ?? null;

      return {
        id: conv.id,
        type: conv.type,
        category: conv.category,
        name: displayName,
        isDisabled: conv.isDisabled,
        privateAdminId: conv.privateAdminId,
        privatePartnerId: conv.privatePartnerId,
        performanceLevelId: conv.performanceLevelId,
        unreadCount,
        participantCount: conv.participants.length,
        lastMessage: lastMsg
          ? {
              id: lastMsg.id,
              content: lastMsg.content,
              senderId: lastMsg.senderId,
              isBroadcast: lastMsg.isBroadcast,
              createdAt: lastMsg.createdAt.toISOString(),
            }
          : null,
        lastMessageAt: conv.lastMessageAt?.toISOString() ?? null,
      };
    }),
  );

  return results;
}

export async function listEligibleChatContacts(actor: ChatActor) {
  if (actor.isAdmin) {
    const partners = await prisma.partner.findMany({
      where: { status: "ACTIVE", user: { status: "ACTIVE" } },
      orderBy: { displayName: "asc" },
      select: {
        id: true,
        code: true,
        displayName: true,
        performanceLevelId: true,
        user: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    return partners.map((p) => ({
      userId: p.user.id,
      partnerId: p.id,
      displayName: p.displayName,
      code: p.code,
      role: "PARTNER" as const,
      performanceLevelId: p.performanceLevelId,
    }));
  }

  // Partners can only initiate private chats with Admins
  const admins = await prisma.user.findMany({
    where: { role: { in: ["SUPER_ADMIN", "ADMIN"] }, status: "ACTIVE" },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    select: { id: true, firstName: true, lastName: true, role: true },
  });
  return admins.map((a) => ({
    userId: a.id,
    partnerId: null,
    displayName: `${a.firstName} ${a.lastName}`.trim() || "Administrateur",
    code: null,
    role: a.role,
    performanceLevelId: null,
  }));
}

export async function getOrCreatePrivateConversation(
  actor: ChatActor,
  targetUserId: string,
) {
  if (targetUserId === actor.userId) {
    throw new ChatError("Impossible de démarrer une conversation avec vous-même.", 400);
  }

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      role: true,
      status: true,
      partner: { select: { id: true, status: true } },
    },
  });

  if (!target || target.status !== "ACTIVE") {
    throw new ChatError("Utilisateur introuvable ou inactif.", 404);
  }

  const targetIsAdmin = isAdminRole(target.role);

  if (actor.isAdmin && targetIsAdmin) {
    throw new ChatError(
      "Les conversations privées sont réservées aux échanges Admin ↔ Partenaire.",
      400,
    );
  }
  if (!actor.isAdmin && !targetIsAdmin) {
    throw new ChatError(
      "Les conversations privées entre partenaires sont interdites.",
      403,
    );
  }

  const adminId = actor.isAdmin ? actor.userId : target.id;
  const partnerUserId = actor.isAdmin ? target.id : actor.userId;

  if (actor.isAdmin && (!target.partner || target.partner.status !== "ACTIVE")) {
    throw new ChatError(
      "Ce partenaire n'est pas approuvé ou actif pour le Chat.",
      403,
    );
  }

  const conv = await prisma.chatConversation.upsert({
    where: {
      privateAdminId_privatePartnerId: {
        privateAdminId: adminId,
        privatePartnerId: partnerUserId,
      },
    },
    create: {
      type: "PRIVATE",
      category: "OTHER",
      privateAdminId: adminId,
      privatePartnerId: partnerUserId,
      createdById: actor.userId,
    },
    update: {},
    select: { id: true },
  });

  await Promise.all([
    prisma.chatParticipant.upsert({
      where: { conversationId_userId: { conversationId: conv.id, userId: adminId } },
      create: { conversationId: conv.id, userId: adminId, isActive: true },
      update: { isActive: true },
    }),
    prisma.chatParticipant.upsert({
      where: { conversationId_userId: { conversationId: conv.id, userId: partnerUserId } },
      create: { conversationId: conv.id, userId: partnerUserId, isActive: true },
      update: { isActive: true },
    }),
  ]);

  return conv.id;
}

export async function listConversationMessages(
  actor: ChatActor,
  conversationId: string,
  opts: { after?: string | null; before?: string | null; limit?: number } = {},
) {
  const conv = await assertConversationAccess(actor, conversationId);
  const limit = Math.min(50, Math.max(10, opts.limit ?? 30));

  const where: Record<string, unknown> = { conversationId };
  if (opts.after) {
    const afterDate = new Date(opts.after);
    if (!Number.isNaN(afterDate.getTime())) {
      where.createdAt = { gt: afterDate };
    }
  } else if (opts.before) {
    const beforeMsg = await prisma.chatMessage.findUnique({
      where: { id: opts.before },
      select: { createdAt: true },
    });
    if (beforeMsg) {
      where.createdAt = { lt: beforeMsg.createdAt };
    }
  }

  const messages = await prisma.chatMessage.findMany({
    where,
    orderBy: { createdAt: opts.after ? "asc" : "desc" },
    take: limit,
    include: {
      sender: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          role: true,
          partner: { select: { displayName: true } },
        },
      },
      replyTo: {
        select: {
          id: true,
          content: true,
          senderId: true,
          sender: {
            select: {
              firstName: true,
              lastName: true,
              role: true,
              partner: { select: { displayName: true } },
            },
          },
        },
      },
    },
  });

  const ordered = opts.after ? messages : [...messages].reverse();

  const pinnedMessages = await prisma.chatMessage.findMany({
    where: { conversationId, isPinned: true },
    orderBy: { pinnedAt: "desc" },
    take: 5,
    select: {
      id: true,
      content: true,
      senderId: true,
      pinnedAt: true,
    },
  });

  const members = conv.participants.map((p) => ({
    userId: p.user.id,
    displayName: formatUserDisplayName(p.user),
    role: p.user.role,
    lastReadAt: p.lastReadAt?.toISOString() ?? null,
  }));

  return {
    conversation: {
      id: conv.id,
      type: conv.type,
      category: conv.category,
      name: conv.name,
      isDisabled: conv.isDisabled,
      members,
    },
    pinnedMessages: pinnedMessages.map((p) => ({
      id: p.id,
      content: p.content,
      senderId: p.senderId,
      pinnedAt: p.pinnedAt?.toISOString() ?? null,
    })),
    messages: ordered.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      senderName: formatUserDisplayName(m.sender),
      senderRole: m.sender.role,
      content: m.content,
      replyTo: m.replyTo
        ? {
            id: m.replyTo.id,
            content: m.replyTo.content,
            senderName: formatUserDisplayName(m.replyTo.sender),
          }
        : null,
      mentionedUserIds: m.mentionedUserIds,
      isPinned: m.isPinned,
      isBroadcast: m.isBroadcast,
      createdAt: m.createdAt.toISOString(),
    })),
    hasMore: !opts.after && messages.length === limit,
  };
}

export async function sendChatMessage(
  actor: ChatActor,
  conversationId: string,
  input: {
    content: string;
    replyToId?: string | null;
    mentionedUserIds?: string[];
  },
) {
  const conv = await assertConversationAccess(actor, conversationId, {
    requireWrite: true,
  });

  const rl = await checkRateLimit("CHAT_MESSAGE", actor.userId);
  if (!rl.allowed) {
    throw new ChatError(
      `Trop de messages envoyés. Réessayez dans ${rl.retryAfterSeconds}s.`,
      429,
    );
  }

  const check = validateChatMessageContent(input.content);
  if (!check.ok) {
    throw new ChatError(check.error, 400);
  }

  let validReplyToId: string | null = null;
  if (input.replyToId) {
    const target = await prisma.chatMessage.findFirst({
      where: { id: input.replyToId, conversationId },
      select: { id: true },
    });
    if (!target) {
      throw new ChatError("Message cité introuvable dans cette conversation.", 404);
    }
    validReplyToId = target.id;
  }

  const memberIds = new Set(conv.participants.map((p) => p.userId));
  const validMentions = Array.from(
    new Set((input.mentionedUserIds ?? []).filter((id) => memberIds.has(id))),
  );

  const now = new Date();
  const created = await prisma.$transaction(async (tx) => {
    const msg = await tx.chatMessage.create({
      data: {
        conversationId,
        senderId: actor.userId,
        content: check.content,
        replyToId: validReplyToId,
        mentionedUserIds: validMentions,
      },
      include: {
        sender: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            partner: { select: { displayName: true } },
          },
        },
        replyTo: {
          select: {
            id: true,
            content: true,
            sender: {
              select: {
                firstName: true,
                lastName: true,
                role: true,
                partner: { select: { displayName: true } },
              },
            },
          },
        },
      },
    });

    await tx.chatConversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: now },
    });

    await tx.chatParticipant.upsert({
      where: { conversationId_userId: { conversationId, userId: actor.userId } },
      create: {
        conversationId,
        userId: actor.userId,
        isActive: true,
        lastReadAt: now,
        lastReadMessageId: msg.id,
      },
      update: {
        lastReadAt: now,
        lastReadMessageId: msg.id,
      },
    });

    return msg;
  });

  // In-app notifications ONLY (strictly NO FCM push, NO email, NO AuditLog)
  try {
    let recipientIds: string[] = [];
    if (conv.type === "PRIVATE") {
      recipientIds = conv.participants
        .map((p) => p.userId)
        .filter((id) => id !== actor.userId);
    } else if (validMentions.length > 0) {
      recipientIds = validMentions.filter((id) => id !== actor.userId);
    }

    if (recipientIds.length > 0) {
      await notifyMany(
        prisma,
        recipientIds.map((userId) => ({
          userId,
          type: "SYSTEM",
          title: `💬 Nouveau message de ${actor.displayName}`,
          body:
            check.content.length > 100
              ? `${check.content.slice(0, 97)}...`
              : check.content,
          link: `/chat?c=${conversationId}`,
        })),
      );
    }
  } catch {
    // Non-blocking in-app alert
  }

  return {
    id: created.id,
    conversationId: created.conversationId,
    senderId: created.senderId,
    senderName: formatUserDisplayName(created.sender),
    senderRole: created.sender.role,
    content: created.content,
    replyTo: created.replyTo
      ? {
          id: created.replyTo.id,
          content: created.replyTo.content,
          senderName: formatUserDisplayName(created.replyTo.sender),
        }
      : null,
    mentionedUserIds: created.mentionedUserIds,
    isPinned: created.isPinned,
    isBroadcast: created.isBroadcast,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function markConversationAsRead(
  actor: ChatActor,
  conversationId: string,
  lastReadMessageId?: string,
) {
  await assertConversationAccess(actor, conversationId);
  const now = new Date();
  await prisma.chatParticipant.upsert({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    create: {
      conversationId,
      userId: actor.userId,
      isActive: true,
      lastReadAt: now,
      lastReadMessageId: lastReadMessageId ?? null,
    },
    update: {
      lastReadAt: now,
      ...(lastReadMessageId ? { lastReadMessageId } : {}),
    },
  });
}

/**
 * Permanent message deletion (Admin only). Hard-deletes the row with no
 * content retention and no AuditLog entry.
 */
export async function deleteChatMessagePermanent(actor: ChatActor, messageId: string) {
  requireChatAdmin(actor);
  const existing = await prisma.chatMessage.findUnique({
    where: { id: messageId },
    select: { id: true, conversationId: true },
  });
  if (!existing) {
    throw new ChatError("Message introuvable.", 404);
  }
  await prisma.chatMessage.delete({ where: { id: messageId } });
  return { ok: true, conversationId: existing.conversationId };
}

export async function togglePinChatMessage(
  actor: ChatActor,
  messageId: string,
  pin: boolean,
) {
  requireChatAdmin(actor);
  const updated = await prisma.chatMessage.update({
    where: { id: messageId },
    data: {
      isPinned: pin,
      pinnedById: pin ? actor.userId : null,
      pinnedAt: pin ? new Date() : null,
    },
    select: { id: true, isPinned: true, conversationId: true },
  });
  return updated;
}

export async function createSpecializedGroup(
  actor: ChatActor,
  input: {
    name: string;
    category: ChatGroupCategory;
    performanceLevelId?: string | null;
    memberUserIds: string[];
  },
) {
  requireChatAdmin(actor);
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    throw new ChatError("Le nom du groupe doit contenir entre 2 et 80 caractères.", 400);
  }

  const admins = await prisma.user.findMany({
    where: { role: { in: ["SUPER_ADMIN", "ADMIN"] }, status: "ACTIVE" },
    select: { id: true },
  });

  const allUserIds = Array.from(
    new Set([...admins.map((a) => a.id), ...input.memberUserIds]),
  );

  const conv = await prisma.chatConversation.create({
    data: {
      type: "SPECIALIZED_GROUP",
      category: input.category,
      name,
      performanceLevelId: input.performanceLevelId ?? null,
      createdById: actor.userId,
      participants: {
        create: allUserIds.map((userId) => ({ userId, isActive: true })),
      },
    },
    select: { id: true, name: true },
  });

  return conv;
}

export async function updateSpecializedGroup(
  actor: ChatActor,
  conversationId: string,
  input: { name?: string; isDisabled?: boolean },
) {
  requireChatAdmin(actor);
  const conv = await prisma.chatConversation.findUnique({
    where: { id: conversationId },
    select: { id: true, type: true },
  });
  if (!conv) throw new ChatError("Groupe introuvable.", 404);
  if (conv.type === "PRIVATE") {
    throw new ChatError("Impossible de renommer une conversation privée.", 400);
  }

  const data: { name?: string; isDisabled?: boolean } = {};
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      throw new ChatError("Le nom du groupe doit contenir entre 2 et 80 caractères.", 400);
    }
    data.name = trimmed;
  }
  if (input.isDisabled !== undefined) {
    data.isDisabled = input.isDisabled;
  }

  return prisma.chatConversation.update({
    where: { id: conversationId },
    data,
    select: { id: true, name: true, isDisabled: true },
  });
}

export async function updateGroupMembers(
  actor: ChatActor,
  conversationId: string,
  input: { addUserIds?: string[]; removeUserIds?: string[] },
) {
  requireChatAdmin(actor);
  const conv = await prisma.chatConversation.findUnique({
    where: { id: conversationId },
    select: { id: true, type: true },
  });
  if (!conv || conv.type !== "SPECIALIZED_GROUP") {
    throw new ChatError("Gestion des membres réservée aux groupes spécialisés.", 400);
  }

  if (input.addUserIds && input.addUserIds.length > 0) {
    await Promise.all(
      input.addUserIds.map((userId) =>
        prisma.chatParticipant.upsert({
          where: { conversationId_userId: { conversationId, userId } },
          create: { conversationId, userId, isActive: true },
          update: { isActive: true },
        }),
      ),
    );
  }

  if (input.removeUserIds && input.removeUserIds.length > 0) {
    await prisma.chatParticipant.updateMany({
      where: {
        conversationId,
        userId: { in: input.removeUserIds },
      },
      data: { isActive: false },
    });
  }

  return { ok: true };
}

export async function deleteConversationPermanent(
  actor: ChatActor,
  conversationId: string,
) {
  requireChatAdmin(actor);
  const conv = await prisma.chatConversation.findUnique({
    where: { id: conversationId },
    select: { id: true, type: true },
  });
  if (!conv) throw new ChatError("Conversation introuvable.", 404);
  if (conv.type === "GLOBAL_GROUP") {
    throw new ChatError("Le Groupe Global ne peut pas être supprimé.", 400);
  }

  await prisma.chatConversation.delete({ where: { id: conversationId } });
  return { ok: true };
}

export async function sendDirectChatBroadcast(
  actor: ChatActor,
  input: {
    content: string;
    targetPartnerUserIds?: string[];
    allActivePartners?: boolean;
  },
) {
  requireChatAdmin(actor);
  const check = validateChatMessageContent(input.content);
  if (!check.ok) throw new ChatError(check.error, 400);

  const partners = await prisma.partner.findMany({
    where: {
      status: "ACTIVE",
      user: {
        status: "ACTIVE",
        ...(input.allActivePartners
          ? {}
          : { id: { in: input.targetPartnerUserIds ?? [] } }),
      },
    },
    select: { userId: true },
  });

  if (partners.length === 0) {
    throw new ChatError("Aucun partenaire éligible sélectionné.", 400);
  }

  let sentCount = 0;
  for (const p of partners) {
    const convId = await getOrCreatePrivateConversation(actor, p.userId);
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.chatMessage.create({
        data: {
          conversationId: convId,
          senderId: actor.userId,
          content: check.content,
          isBroadcast: true,
        },
      });
      await tx.chatConversation.update({
        where: { id: convId },
        data: { lastMessageAt: now },
      });
    });
    sentCount += 1;
  }

  // In-app notification only (no FCM push, no email)
  try {
    await notifyMany(
      prisma,
      partners.map((p) => ({
        userId: p.userId,
        type: "SYSTEM",
        title: `📢 Message de ${actor.displayName}`,
        body: check.content.length > 100 ? `${check.content.slice(0, 97)}...` : check.content,
        link: "/chat",
      })),
    );
  } catch {
    // Non-blocking
  }

  return { ok: true, sentCount };
}

export async function suspendPartnerChat(
  actor: ChatActor,
  input: {
    targetUserId: string;
    type: ChatSuspensionType;
    reason?: string;
    durationHours?: number;
  },
) {
  requireChatAdmin(actor);
  const target = await prisma.user.findUnique({
    where: { id: input.targetUserId },
    select: { id: true, role: true },
  });
  if (!target || isAdminRole(target.role)) {
    throw new ChatError("Seuls les comptes partenaires peuvent être suspendus du Chat.", 400);
  }

  const expiresAt =
    input.type === "TEMPORARY"
      ? new Date(Date.now() + Math.max(1, input.durationHours ?? 24) * 3600 * 1000)
      : null;

  return prisma.chatSuspension.upsert({
    where: { userId: input.targetUserId },
    create: {
      userId: input.targetUserId,
      type: input.type,
      reason: input.reason?.trim() || null,
      expiresAt,
      suspendedById: actor.userId,
      isActive: true,
    },
    update: {
      type: input.type,
      reason: input.reason?.trim() || null,
      expiresAt,
      suspendedById: actor.userId,
      isActive: true,
    },
  });
}

export async function restorePartnerChat(actor: ChatActor, targetUserId: string) {
  requireChatAdmin(actor);
  await prisma.chatSuspension.updateMany({
    where: { userId: targetUserId },
    data: { isActive: false },
  });
  return { ok: true };
}

export async function listActiveChatSuspensions(actor: ChatActor) {
  requireChatAdmin(actor);
  return prisma.chatSuspension.findMany({
    where: { isActive: true },
    orderBy: { updatedAt: "desc" },
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          partner: { select: { displayName: true, code: true } },
        },
      },
    },
  });
}

export async function createChatReport(
  actor: ChatActor,
  input: {
    conversationId: string;
    messageId?: string | null;
    reportedUserId: string;
    reason: string;
    details?: string | null;
  },
) {
  await assertConversationAccess(actor, input.conversationId);
  const rl = await checkRateLimit("CHAT_REPORT", actor.userId);
  if (!rl.allowed) {
    throw new ChatError("Trop de signalements envoyés récemment.", 429);
  }

  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 200) {
    throw new ChatError("Le motif du signalement est invalide.", 400);
  }

  return prisma.chatReport.create({
    data: {
      conversationId: input.conversationId,
      messageId: input.messageId ?? null,
      reporterId: actor.userId,
      reportedUserId: input.reportedUserId,
      reason,
      details: input.details?.trim() || null,
    },
  });
}

export async function listChatReports(actor: ChatActor, status?: ChatReportStatus) {
  requireChatAdmin(actor);
  return prisma.chatReport.findMany({
    where: status ? { status } : {},
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      conversation: { select: { id: true, type: true, name: true } },
      message: { select: { id: true, content: true, createdAt: true } },
      reporter: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          role: true,
          partner: { select: { displayName: true } },
        },
      },
      reportedUser: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          role: true,
          partner: { select: { displayName: true } },
        },
      },
    },
  });
}

export async function reviewChatReport(
  actor: ChatActor,
  reportId: string,
  input: { status: ChatReportStatus; resolutionNote?: string | null },
) {
  requireChatAdmin(actor);
  return prisma.chatReport.update({
    where: { id: reportId },
    data: {
      status: input.status,
      reviewedById: actor.userId,
      reviewedAt: new Date(),
      resolutionNote: input.resolutionNote?.trim() || null,
    },
  });
}
