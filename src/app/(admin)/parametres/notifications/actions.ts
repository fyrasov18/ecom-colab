"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/rbac";
import { PERMISSIONS, requirePermission } from "@/lib/permissions";
import { deletePushDeviceAdmin } from "@/modules/push/queries";
import {
  GLOBAL_PREF_KEYS,
  roleEventPreferenceKey,
  upsertPushPreference,
} from "@/modules/push/preferences";
import { sendTestPushToUser } from "@/modules/push/service";

export async function toggleGlobalPushSettingAction(
  key: "PUSH_ENABLED" | "ADMIN_ENABLED" | "PARTNER_ENABLED",
  enabled: boolean,
) {
  const user = await requireSession(["SUPER_ADMIN", "ADMIN"]);
  await requirePermission(PERMISSIONS.MANAGE_SETTINGS);

  const prefKey = GLOBAL_PREF_KEYS[key];
  await upsertPushPreference({
    preferenceKey: prefKey,
    eventType: key,
    enabled,
    role: key === "ADMIN_ENABLED" ? "ADMIN" : key === "PARTNER_ENABLED" ? "PARTNER" : null,
    updatedById: user.id,
  });

  revalidatePath("/parametres/notifications");
  return { ok: true };
}

export async function toggleEventPushSettingAction(
  role: "ADMIN" | "PARTNER",
  eventType: string,
  enabled: boolean,
) {
  const user = await requireSession(["SUPER_ADMIN", "ADMIN"]);
  await requirePermission(PERMISSIONS.MANAGE_SETTINGS);

  await upsertPushPreference({
    preferenceKey: roleEventPreferenceKey(role, eventType),
    eventType,
    enabled,
    role,
    updatedById: user.id,
  });

  revalidatePath("/parametres/notifications");
  return { ok: true };
}

export async function removePushDeviceAdminAction(deviceId: string) {
  await requireSession(["SUPER_ADMIN", "ADMIN"]);
  await requirePermission(PERMISSIONS.MANAGE_SETTINGS);

  await deletePushDeviceAdmin(deviceId);

  revalidatePath("/parametres/notifications");
  return { ok: true };
}

export async function sendTestPushAdminAction() {
  const user = await requireSession(["SUPER_ADMIN", "ADMIN"]);
  const result = await sendTestPushToUser(user.id);
  revalidatePath("/parametres/notifications");
  return result;
}

export async function sendTestPushPartnerAction() {
  const user = await requireSession(["PARTNER"]);
  const result = await sendTestPushToUser(user.id);
  return result;
}
