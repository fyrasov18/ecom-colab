"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/rbac";
import {
  PARTNER_USER_PREF_EVENTS,
  upsertPushPreference,
  userEventPreferenceKey,
} from "@/modules/push/preferences";

export async function togglePartnerPushPreferenceAction(
  key: keyof typeof PARTNER_USER_PREF_EVENTS,
  enabled: boolean,
) {
  const user = await requireSession(["PARTNER"]);
  const eventType = PARTNER_USER_PREF_EVENTS[key];

  await upsertPushPreference({
    preferenceKey: userEventPreferenceKey(user.id, eventType),
    eventType,
    enabled,
    role: "PARTNER",
    userId: user.id,
    updatedById: user.id,
  });

  revalidatePath("/mon-compte");
  return { ok: true };
}
