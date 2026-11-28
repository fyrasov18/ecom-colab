import type { PartnerStatus, Prisma, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/modules/audit/service";
import { dispatchPushToUsers } from "./service";

export type BroadcastAudienceInput =
  | { mode: "ALL" }
  | { mode: "SELECTED"; partnerIds: string[] }
  | { mode: "PERFORMANCE_LEVEL"; performanceLevelId: string }
  | {
      mode: "FILTER";
      status?: PartnerStatus;
      hasOrders?: "YES" | "NO";
    };

function buildPartnerWhere(audience: BroadcastAudienceInput): Prisma.PartnerWhereInput {
  const base: Prisma.PartnerWhereInput = {
    user: { status: "ACTIVE" },
  };

  if (audience.mode === "ALL") {
    return { ...base, status: "ACTIVE" };
  }

  if (audience.mode === "SELECTED") {
    const ids = audience.partnerIds.filter(Boolean);
    if (ids.length === 0) return { id: "__none__" };
    return { ...base, id: { in: ids } };
  }

  if (audience.mode === "PERFORMANCE_LEVEL") {
    return {
      ...base,
      status: "ACTIVE",
      performanceLevelId: audience.performanceLevelId,
    };
  }

  // FILTER mode
  return {
    ...base,
    ...(audience.status ? { status: audience.status } : {}),
    ...(audience.hasOrders === "YES"
      ? { orders: { some: {} } }
      : audience.hasOrders === "NO"
        ? { orders: { none: {} } }
        : {}),
  };
}

export async function resolveBroadcastRecipients(audience: BroadcastAudienceInput) {
  const where = buildPartnerWhere(audience);
  const partners = await prisma.partner.findMany({
    where,
    select: {
      id: true,
      displayName: true,
      code: true,
      user: {
        select: { id: true, role: true },
      },
    },
  });

  return partners.map((p) => ({
    partnerId: p.id,
    displayName: p.displayName,
    code: p.code,
    userId: p.user.id,
    role: p.user.role as Role,
  }));
}

export async function estimateBroadcastAudienceCount(audience: BroadcastAudienceInput) {
  const where = buildPartnerWhere(audience);
  return prisma.partner.count({ where });
}

export type PartnerBroadcastInput = {
  campaignId: string;
  title: string;
  body: string;
  imageUrl?: string | null;
  targetUrl?: string | null;
  audience: BroadcastAudienceInput;
  actorId: string;
};

/**
 * Dispatches a targeted or global announcement to Partner accounts in chunked
 * batches (Vercel serverless friendly), with strict campaignId idempotency.
 */
export async function dispatchPartnerBroadcast(input: PartnerBroadcastInput) {
  const recipients = await resolveBroadcastRecipients(input.audience);
  if (recipients.length === 0) {
    return {
      ok: false as const,
      error: "Aucun partenaire éligible trouvé pour cette audience.",
      totalRecipients: 0,
      notifiedUsers: 0,
      pushSentDevices: 0,
      pushFailedDevices: 0,
    };
  }

  const BATCH_SIZE = 25;
  let notifiedUsers = 0;
  let pushSentDevices = 0;
  let pushFailedDevices = 0;

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const chunk = recipients.slice(i, i + BATCH_SIZE);
    const res = await dispatchPushToUsers(
      chunk.map((r) => ({ id: r.userId, role: r.role })),
      {
        eventType: "ANNOUNCEMENT_PUBLISHED",
        type: "ANNOUNCEMENT",
        title: input.title,
        body: input.body,
        link: input.targetUrl?.trim() || "/mes-notifications",
        imageUrl: input.imageUrl?.trim() || null,
        relatedEntityType: "Broadcast",
        relatedEntityId: input.campaignId,
        idempotencyKey: `broadcast:${input.campaignId}`,
      },
    );
    notifiedUsers += res.notifiedUsers;
    pushSentDevices += res.pushSentDevices;
    pushFailedDevices += res.pushFailedDevices;
  }

  await recordAudit(prisma, {
    actorId: input.actorId,
    action: "PARTNER_BROADCAST_SENT",
    entityType: "Broadcast",
    entityId: input.campaignId,
    after: {
      audienceMode: input.audience.mode,
      totalRecipients: recipients.length,
      notifiedUsers,
      pushSentDevices,
      pushFailedDevices,
      title: input.title,
    },
  });

  return {
    ok: true as const,
    totalRecipients: recipients.length,
    notifiedUsers,
    pushSentDevices,
    pushFailedDevices,
  };
}
