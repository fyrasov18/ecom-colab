import type { Role } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/roles";

export class ChatError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ChatError";
    this.status = status;
  }
}

export type ChatActor = {
  userId: string;
  role: Role;
  isAdmin: boolean;
  displayName: string;
  partnerId: string | null;
};

/**
 * Server-side Chat eligibility gate:
 * - User must be authenticated and User.status === "ACTIVE".
 * - ADMIN / SUPER_ADMIN always have full Chat access.
 * - PARTNER must have Partner.status === "ACTIVE" and no active ChatSuspension.
 */
export async function requireChatActor(): Promise<ChatActor> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new ChatError("Authentification requise.", 401);
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      role: true,
      status: true,
      firstName: true,
      lastName: true,
      partner: {
        select: { id: true, status: true, displayName: true },
      },
      chatSuspension: {
        select: {
          id: true,
          type: true,
          reason: true,
          expiresAt: true,
          isActive: true,
        },
      },
    },
  });

  if (!user || user.status !== "ACTIVE") {
    throw new ChatError("Votre compte est inactif ou suspendu.", 403);
  }

  const isAdmin = isAdminRole(user.role);

  if (!isAdmin) {
    if (!user.partner || user.partner.status !== "ACTIVE") {
      throw new ChatError(
        "L'accès au Chat est réservé aux partenaires approuvés et actifs.",
        403,
      );
    }

    if (user.chatSuspension?.isActive) {
      if (
        user.chatSuspension.type === "TEMPORARY" &&
        user.chatSuspension.expiresAt &&
        user.chatSuspension.expiresAt <= new Date()
      ) {
        await prisma.chatSuspension.update({
          where: { id: user.chatSuspension.id },
          data: { isActive: false },
        });
      } else {
        const until =
          user.chatSuspension.type === "TEMPORARY" && user.chatSuspension.expiresAt
            ? ` jusqu'au ${user.chatSuspension.expiresAt.toLocaleString("fr-FR")}`
            : " (permanente)";
        const reason = user.chatSuspension.reason ? ` Motif : ${user.chatSuspension.reason}` : "";
        throw new ChatError(
          `Votre accès au Chat est suspendu${until}.${reason}`,
          403,
        );
      }
    }
  }

  const fullName = `${user.firstName} ${user.lastName}`.trim();
  const displayName = isAdmin
    ? fullName || "Administrateur"
    : user.partner?.displayName || fullName || "Partenaire";

  return {
    userId: user.id,
    role: user.role,
    isAdmin,
    displayName,
    partnerId: user.partner?.id ?? null,
  };
}

export function requireChatAdmin(actor: ChatActor): void {
  if (!actor.isAdmin) {
    throw new ChatError("Action réservée aux administrateurs.", 403);
  }
}

/**
 * Ensures the single Global Group exists and that the eligible actor is an active member.
 */
export async function ensureGlobalChatGroup(actor: ChatActor) {
  let globalGroup = await prisma.chatConversation.findFirst({
    where: { type: "GLOBAL_GROUP" },
    select: { id: true, isDisabled: true },
  });

  if (!globalGroup) {
    globalGroup = await prisma.chatConversation.create({
      data: {
        type: "GLOBAL_GROUP",
        category: "GLOBAL",
        name: "Groupe Global EcomPartner",
        createdById: actor.userId,
      },
      select: { id: true, isDisabled: true },
    });
  }

  await prisma.chatParticipant.upsert({
    where: {
      conversationId_userId: {
        conversationId: globalGroup.id,
        userId: actor.userId,
      },
    },
    create: {
      conversationId: globalGroup.id,
      userId: actor.userId,
      isActive: true,
    },
    update: {
      isActive: true,
    },
  });

  return globalGroup.id;
}

/**
 * Synchronizes Global Group membership when a Partner's platform status changes:
 * - On SUSPENDED/REJECTED/PENDING: revokes Global Group access while preserving
 *   all messages and specialized-group memberships.
 * - On ACTIVE: restores Global Group access automatically.
 */
export async function syncPartnerGlobalChatAccess(
  partnerUserId: string,
  isEligible: boolean,
) {
  const globalGroup = await prisma.chatConversation.findFirst({
    where: { type: "GLOBAL_GROUP" },
    select: { id: true },
  });
  if (!globalGroup) return;

  if (isEligible) {
    await prisma.chatParticipant.upsert({
      where: {
        conversationId_userId: {
          conversationId: globalGroup.id,
          userId: partnerUserId,
        },
      },
      create: {
        conversationId: globalGroup.id,
        userId: partnerUserId,
        isActive: true,
      },
      update: { isActive: true },
    });
  } else {
    await prisma.chatParticipant.updateMany({
      where: {
        conversationId: globalGroup.id,
        userId: partnerUserId,
      },
      data: { isActive: false },
    });
  }
}
