import { prisma } from "@/lib/prisma";
import type {
  PartnerPresenceItem,
  PartnerPresenceStatus,
  PartnersPresenceResponse,
} from "./schemas";

export const HEARTBEAT_THROTTLE_SECONDS = 60;
export const ONLINE_WINDOW_SECONDS = 120;

export const HEARTBEAT_THROTTLE_MS = HEARTBEAT_THROTTLE_SECONDS * 1000;
export const ONLINE_WINDOW_MS = ONLINE_WINDOW_SECONDS * 1000;

/**
 * Pure helper: returns true if `lastSeenAt` is missing or older than 60 seconds.
 */
export function shouldUpdateLastSeen(
  lastSeenAt: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!lastSeenAt) return true;
  return now.getTime() - lastSeenAt.getTime() >= HEARTBEAT_THROTTLE_MS;
}

/**
 * Pure helper: partner is "online" when `lastSeenAt` is within the last 120 seconds.
 */
export function computePresenceStatus(
  lastSeenAt: Date | null | undefined,
  now: Date = new Date(),
): PartnerPresenceStatus {
  if (!lastSeenAt) return "offline";
  return now.getTime() - lastSeenAt.getTime() <= ONLINE_WINDOW_MS
    ? "online"
    : "offline";
}

/**
 * Updates `User.lastSeenAt` only if it is NULL or older than 60 seconds,
 * throttling database writes cleanly in a single conditional query.
 */
export async function recordHeartbeat(
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const threshold = new Date(now.getTime() - HEARTBEAT_THROTTLE_MS);
  const result = await prisma.user.updateMany({
    where: {
      id: userId,
      OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: threshold } }],
    },
    data: { lastSeenAt: now },
  });
  return result.count > 0;
}

/**
 * Returns presence status for all ACTIVE partners.
 */
export async function getPartnersPresence(
  now: Date = new Date(),
): Promise<PartnersPresenceResponse> {
  const rows = await prisma.partner.findMany({
    where: { status: "ACTIVE" },
    orderBy: { displayName: "asc" },
    select: {
      id: true,
      code: true,
      displayName: true,
      user: {
        select: { lastSeenAt: true },
      },
    },
  });

  let onlineCount = 0;
  const partners: PartnerPresenceItem[] = rows.map((row) => {
    const lastSeen = row.user.lastSeenAt;
    const status = computePresenceStatus(lastSeen, now);
    if (status === "online") onlineCount += 1;
    return {
      partnerId: row.id,
      code: row.code,
      displayName: row.displayName,
      lastSeenAt: lastSeen ? lastSeen.toISOString() : null,
      status,
    };
  });

  return {
    onlineCount,
    totalCount: partners.length,
    partners,
  };
}
