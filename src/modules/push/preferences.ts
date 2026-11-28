import type { PrismaClient, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  PUSH_EVENTS,
  PUSH_EVENT_LIST,
  type PushEventDefinition,
  type PushEventKey,
} from "./events";

export const GLOBAL_PREF_KEYS = {
  PUSH_ENABLED: "global:push_enabled",
  ADMIN_ENABLED: "global:admin_enabled",
  PARTNER_ENABLED: "global:partner_enabled",
} as const;

export const PARTNER_USER_PREF_EVENTS = {
  PUSH_ENABLED: "PARTNER_PUSH_ENABLED",
  CAT_ORDERS: "PARTNER_CAT_ORDERS",
  CAT_FINANCE: "PARTNER_CAT_FINANCE",
  CAT_ANNOUNCEMENTS: "PARTNER_CAT_ANNOUNCEMENTS",
} as const;

export function roleEventPreferenceKey(role: "ADMIN" | "PARTNER", eventType: string): string {
  return `role:${role}:${eventType}`;
}

export function userEventPreferenceKey(userId: string, eventType: string): string {
  return `user:${userId}:${eventType}`;
}

export type PushSettingsSnapshot = {
  pushEnabled: boolean;
  adminEnabled: boolean;
  partnerEnabled: boolean;
  adminEvents: Record<string, boolean>;
  partnerEvents: Record<string, boolean>;
};

export type PartnerPushPreferencesSnapshot = {
  pushEnabled: boolean;
  ordersEnabled: boolean;
  financeEnabled: boolean;
  announcementsEnabled: boolean;
};

export async function getPartnerPushPreferences(
  userId: string,
  db: PrismaClient = prisma,
): Promise<PartnerPushPreferencesSnapshot> {
  const keys = [
    userEventPreferenceKey(userId, PARTNER_USER_PREF_EVENTS.PUSH_ENABLED),
    userEventPreferenceKey(userId, PARTNER_USER_PREF_EVENTS.CAT_ORDERS),
    userEventPreferenceKey(userId, PARTNER_USER_PREF_EVENTS.CAT_FINANCE),
    userEventPreferenceKey(userId, PARTNER_USER_PREF_EVENTS.CAT_ANNOUNCEMENTS),
  ];

  const rows = await db.pushNotificationPreference.findMany({
    where: { preferenceKey: { in: keys } },
    select: { preferenceKey: true, enabled: true },
  });
  const map = new Map(rows.map((r) => [r.preferenceKey, r.enabled]));

  return {
    pushEnabled: map.get(keys[0]) ?? true,
    ordersEnabled: map.get(keys[1]) ?? true,
    financeEnabled: map.get(keys[2]) ?? true,
    announcementsEnabled: map.get(keys[3]) ?? true,
  };
}

export async function getPushSettingsSnapshot(
  db: PrismaClient = prisma,
): Promise<PushSettingsSnapshot> {
  const rows = await db.pushNotificationPreference.findMany({
    where: { userId: null },
    select: { preferenceKey: true, enabled: true },
  });

  const map = new Map(rows.map((r) => [r.preferenceKey, r.enabled]));

  const pushEnabled = map.get(GLOBAL_PREF_KEYS.PUSH_ENABLED) ?? true;
  const adminEnabled = map.get(GLOBAL_PREF_KEYS.ADMIN_ENABLED) ?? true;
  const partnerEnabled = map.get(GLOBAL_PREF_KEYS.PARTNER_ENABLED) ?? true;

  const adminEvents: Record<string, boolean> = {};
  const partnerEvents: Record<string, boolean> = {};

  for (const evt of PUSH_EVENT_LIST) {
    if (evt.adminSupported) {
      adminEvents[evt.key] =
        map.get(roleEventPreferenceKey("ADMIN", evt.key)) ?? evt.defaultEnabled;
    }
    if (evt.partnerSupported) {
      partnerEvents[evt.key] =
        map.get(roleEventPreferenceKey("PARTNER", evt.key)) ?? evt.defaultEnabled;
    }
  }

  return {
    pushEnabled,
    adminEnabled,
    partnerEnabled,
    adminEvents,
    partnerEvents,
  };
}

export async function upsertPushPreference(opts: {
  preferenceKey: string;
  eventType: string;
  enabled: boolean;
  role?: Role | null;
  userId?: string | null;
  updatedById?: string;
}) {
  return prisma.pushNotificationPreference.upsert({
    where: { preferenceKey: opts.preferenceKey },
    create: {
      preferenceKey: opts.preferenceKey,
      eventType: opts.eventType,
      enabled: opts.enabled,
      role: opts.role ?? null,
      userId: opts.userId ?? null,
      updatedById: opts.updatedById ?? null,
    },
    update: {
      enabled: opts.enabled,
      updatedById: opts.updatedById ?? null,
    },
  });
}

export async function isPushEventEnabledForUser(opts: {
  userId: string;
  role: Role;
  eventType: PushEventKey | string;
}): Promise<boolean> {
  const def: PushEventDefinition | undefined = PUSH_EVENTS[opts.eventType as PushEventKey];
  const defaultVal = def ? def.defaultEnabled : true;
  const roleBucket: "ADMIN" | "PARTNER" = opts.role === "PARTNER" ? "PARTNER" : "ADMIN";

  const partnerCatKey =
    roleBucket === "PARTNER"
      ? def?.category === "ORDERS"
        ? PARTNER_USER_PREF_EVENTS.CAT_ORDERS
        : def?.category === "FINANCE"
          ? PARTNER_USER_PREF_EVENTS.CAT_FINANCE
          : opts.eventType === "ANNOUNCEMENT_PUBLISHED" || def?.category === "SYSTEM"
            ? PARTNER_USER_PREF_EVENTS.CAT_ANNOUNCEMENTS
            : null
      : null;

  const keys = [
    GLOBAL_PREF_KEYS.PUSH_ENABLED,
    roleBucket === "ADMIN" ? GLOBAL_PREF_KEYS.ADMIN_ENABLED : GLOBAL_PREF_KEYS.PARTNER_ENABLED,
    roleEventPreferenceKey(roleBucket, opts.eventType),
    userEventPreferenceKey(opts.userId, opts.eventType),
    ...(roleBucket === "PARTNER"
      ? [userEventPreferenceKey(opts.userId, PARTNER_USER_PREF_EVENTS.PUSH_ENABLED)]
      : []),
    ...(partnerCatKey ? [userEventPreferenceKey(opts.userId, partnerCatKey)] : []),
  ];

  const rows = await prisma.pushNotificationPreference.findMany({
    where: { preferenceKey: { in: keys } },
    select: { preferenceKey: true, enabled: true },
  });
  const map = new Map(rows.map((r) => [r.preferenceKey, r.enabled]));

  // Platform-wide kill switches
  if (map.get(GLOBAL_PREF_KEYS.PUSH_ENABLED) === false) return false;
  if (
    roleBucket === "ADMIN" &&
    map.get(GLOBAL_PREF_KEYS.ADMIN_ENABLED) === false
  ) {
    return false;
  }
  if (
    roleBucket === "PARTNER" &&
    map.get(GLOBAL_PREF_KEYS.PARTNER_ENABLED) === false
  ) {
    return false;
  }

  // Mandatory critical account/security messages cannot be silenced by optional user preferences
  if (def?.mandatory) {
    return true;
  }

  if (roleBucket === "PARTNER") {
    if (
      map.get(userEventPreferenceKey(opts.userId, PARTNER_USER_PREF_EVENTS.PUSH_ENABLED)) === false
    ) {
      return false;
    }
    if (
      partnerCatKey &&
      map.get(userEventPreferenceKey(opts.userId, partnerCatKey)) === false
    ) {
      return false;
    }
  }

  const userOverride = map.get(userEventPreferenceKey(opts.userId, opts.eventType));
  if (userOverride !== undefined) return userOverride;

  const roleDefault = map.get(roleEventPreferenceKey(roleBucket, opts.eventType));
  if (roleDefault !== undefined) return roleDefault;

  return defaultVal;
}
