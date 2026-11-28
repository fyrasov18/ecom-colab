"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/rbac";
import { PERMISSIONS, requirePermission } from "@/lib/permissions";
import {
  dispatchPartnerBroadcast,
  estimateBroadcastAudienceCount,
  type BroadcastAudienceInput,
} from "@/modules/push/broadcast";

const audienceSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("ALL") }),
  z.object({ mode: z.literal("SELECTED"), partnerIds: z.array(z.string().min(1)) }),
  z.object({ mode: z.literal("PERFORMANCE_LEVEL"), performanceLevelId: z.string().min(1) }),
  z.object({
    mode: z.literal("FILTER"),
    status: z.enum(["ACTIVE", "PENDING", "SUSPENDED"]).optional(),
    hasOrders: z.enum(["YES", "NO"]).optional(),
  }),
]);

const broadcastSchema = z.object({
  campaignId: z.string().trim().min(6).max(100),
  title: z.string().trim().min(2, "Le titre est obligatoire.").max(140),
  body: z.string().trim().min(2, "Le message est obligatoire.").max(500),
  imageUrl: z.string().trim().max(1000).optional().nullable(),
  targetUrl: z.string().trim().max(500).optional().nullable(),
  audience: audienceSchema,
});

export async function estimateAudienceAction(audience: BroadcastAudienceInput) {
  await requireSession(["SUPER_ADMIN", "ADMIN"]);
  await requirePermission(PERMISSIONS.MANAGE_SETTINGS);

  const parsed = audienceSchema.safeParse(audience);
  if (!parsed.success) return { count: 0 };

  const count = await estimateBroadcastAudienceCount(parsed.data);
  return { count };
}

export async function sendPartnerBroadcastAction(raw: unknown) {
  const user = await requireSession(["SUPER_ADMIN", "ADMIN"]);
  await requirePermission(PERMISSIONS.MANAGE_SETTINGS);

  const parsed = broadcastSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: parsed.error.issues[0]?.message || "Données d'annonce invalides.",
    };
  }

  const res = await dispatchPartnerBroadcast({
    ...parsed.data,
    actorId: user.id,
  });

  revalidatePath("/parametres/notifications");
  revalidatePath("/notifications");
  revalidatePath("/mes-notifications");
  return res;
}
