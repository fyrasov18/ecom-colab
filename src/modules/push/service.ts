import type { NotificationType, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasPermission, type Permission } from "@/lib/permissions";
import { PUSH_EVENTS, type PushEventKey } from "./events";
import { sendMulticastPush } from "./firebase-admin";
import { isPushEventEnabledForUser } from "./preferences";

export type DispatchPushInput = {
  eventType: PushEventKey | string;
  type?: NotificationType;
  title: string;
  body: string;
  link?: string | null;
  imageUrl?: string | null;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
  /**
   * Base idempotency key for this logical event. Per-recipient suffix is
   * appended automatically so one event never duplicates per recipient.
   */
  idempotencyKey?: string;
};

/**
 * Core server-side dispatcher:
 * 1. Creates Notification history rows (idempotent per recipient when idempotencyKey is provided).
 * 2. Evaluates global, role, and per-user preferences.
 * 3. Fetches active FCM device tokens for eligible recipients.
 * 4. Sends multicast push via Firebase Admin SDK and updates delivery status.
 * 5. Automatically deactivates invalid/expired FCM tokens.
 *
 * Never throws out to business transactions — failures are logged to the Notification row.
 */
export async function dispatchPushToUsers(
  recipients: Array<{ id: string; role: Role }>,
  input: DispatchPushInput,
): Promise<{
  notifiedUsers: number;
  pushSentDevices: number;
  pushFailedDevices: number;
}> {
  if (recipients.length === 0) {
    return { notifiedUsers: 0, pushSentDevices: 0, pushFailedDevices: 0 };
  }

  const def = PUSH_EVENTS[input.eventType as PushEventKey];
  const notificationType: NotificationType = input.type ?? def?.notificationType ?? "SYSTEM";

  let notifiedUsers = 0;
  let pushSentDevices = 0;
  let pushFailedDevices = 0;

  for (const recipient of recipients) {
    try {
      const perUserKey = input.idempotencyKey
        ? `${input.idempotencyKey}:${recipient.id}`
        : undefined;

      if (perUserKey) {
        const existing = await prisma.notification.findUnique({
          where: { idempotencyKey: perUserKey },
          select: { id: true },
        });
        if (existing) {
          continue; // Idempotent: already dispatched for this recipient
        }
      }

      const enabled = await isPushEventEnabledForUser({
        userId: recipient.id,
        role: recipient.role,
        eventType: input.eventType,
      });

      const created = await prisma.notification.create({
        data: {
          userId: recipient.id,
          type: notificationType,
          eventType: input.eventType,
          title: input.title,
          body: input.body,
          link: input.link ?? null,
          relatedEntityType: input.relatedEntityType ?? null,
          relatedEntityId: input.relatedEntityId ?? null,
          idempotencyKey: perUserKey ?? null,
          deliveryStatus: enabled ? "PENDING" : "SKIPPED",
        },
        select: { id: true },
      });
      notifiedUsers += 1;

      if (!enabled) {
        continue;
      }

      const devices = await prisma.pushDevice.findMany({
        where: { userId: recipient.id, isActive: true },
        select: { fcmToken: true },
      });

      if (devices.length === 0) {
        await prisma.notification.update({
          where: { id: created.id },
          data: { deliveryStatus: "IN_APP_ONLY" },
        });
        continue;
      }

      const tokens = devices.map((d) => d.fcmToken);
      const result = await sendMulticastPush({
        tokens,
        title: input.title,
        body: input.body,
        link: input.link ?? "/",
        imageUrl: input.imageUrl ?? undefined,
        tag: perUserKey ?? created.id,
        notificationId: created.id,
      });

      if (result.invalidTokens.length > 0) {
        await prisma.pushDevice.updateMany({
          where: { fcmToken: { in: result.invalidTokens } },
          data: { isActive: false },
        });
      }

      pushSentDevices += result.successCount;
      pushFailedDevices += result.failureCount;

      const deliveryStatus =
        result.successCount > 0 && result.failureCount === 0
          ? "SENT"
          : result.successCount > 0
            ? "PARTIAL"
            : "FAILED";

      await prisma.notification.update({
        where: { id: created.id },
        data: {
          deliveryStatus,
          deliveryError: result.errors.length > 0 ? result.errors.slice(0, 3).join(" | ") : null,
          sentAt: result.successCount > 0 ? new Date() : null,
        },
      });
    } catch (err) {
      console.error("[push] Failed to dispatch push for recipient", {
        recipientId: recipient.id,
        eventType: input.eventType,
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }

  return { notifiedUsers, pushSentDevices, pushFailedDevices };
}

/**
 * Dispatches a push + notification history record to active back-office admins.
 * Optionally filters ADMINs by granular permission (SUPER_ADMIN always included).
 */
export async function dispatchAdminPushEvent(
  input: DispatchPushInput & { requiredPermission?: Permission },
) {
  try {
    const admins = await prisma.user.findMany({
      where: { role: { in: ["SUPER_ADMIN", "ADMIN"] }, status: "ACTIVE" },
      select: { id: true, role: true },
    });

    const eligible: Array<{ id: string; role: Role }> = [];
    for (const admin of admins) {
      if (
        !input.requiredPermission ||
        admin.role === "SUPER_ADMIN" ||
        (await hasPermission(admin, input.requiredPermission, prisma))
      ) {
        eligible.push(admin);
      }
    }

    return await dispatchPushToUsers(eligible, input);
  } catch (err) {
    console.error("[push] dispatchAdminPushEvent failed", {
      eventType: input.eventType,
      error: err instanceof Error ? err.message : "Unknown error",
    });
    return { notifiedUsers: 0, pushSentDevices: 0, pushFailedDevices: 0 };
  }
}

/**
 * Dispatches a push + notification history record strictly to the single Partner
 * owning `partnerId`. Never leaks to any other partner.
 */
export async function dispatchPartnerPushEvent(
  partnerId: string,
  input: DispatchPushInput,
) {
  try {
    const partner = await prisma.partner.findUnique({
      where: { id: partnerId },
      select: {
        user: {
          select: { id: true, role: true, status: true },
        },
      },
    });
    if (!partner?.user || partner.user.status !== "ACTIVE") {
      return { notifiedUsers: 0, pushSentDevices: 0, pushFailedDevices: 0 };
    }

    return await dispatchPushToUsers(
      [{ id: partner.user.id, role: partner.user.role }],
      input,
    );
  } catch (err) {
    console.error("[push] dispatchPartnerPushEvent failed", {
      partnerId,
      eventType: input.eventType,
      error: err instanceof Error ? err.message : "Unknown error",
    });
    return { notifiedUsers: 0, pushSentDevices: 0, pushFailedDevices: 0 };
  }
}

/**
 * Sends an immediate real FCM test notification to all active devices of `userId`
 * and returns the exact delivery outcome and errors.
 */
export async function sendTestPushToUser(userId: string) {
  const devices = await prisma.pushDevice.findMany({
    where: { userId, isActive: true },
    select: { id: true, fcmToken: true, browser: true, deviceType: true },
  });

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });

  if (devices.length === 0) {
    return {
      ok: false,
      configured: true,
      deviceCount: 0,
      successCount: 0,
      failureCount: 0,
      errors: ["Aucun appareil actif enregistré pour ce compte."],
    };
  }

  const title = "🔔 Test Push EcomPartner";
  const body = "Les notifications Push fonctionnent correctement sur cet appareil.";
  const link = user?.role === "PARTNER" ? "/mon-compte" : "/parametres/notifications";

  const notification = await prisma.notification.create({
    data: {
      userId,
      type: "SYSTEM",
      eventType: PUSH_EVENTS.TEST_NOTIFICATION.key,
      title,
      body,
      link,
      relatedEntityType: "System",
      deliveryStatus: "PENDING",
    },
    select: { id: true },
  });

  const result = await sendMulticastPush({
    tokens: devices.map((d) => d.fcmToken),
    title,
    body,
    link,
    tag: `test-${notification.id}`,
    notificationId: notification.id,
  });

  if (result.invalidTokens.length > 0) {
    await prisma.pushDevice.updateMany({
      where: { fcmToken: { in: result.invalidTokens } },
      data: { isActive: false },
    });
  }

  const deliveryStatus =
    result.successCount > 0 && result.failureCount === 0
      ? "SENT"
      : result.successCount > 0
        ? "PARTIAL"
        : "FAILED";

  await prisma.notification.update({
    where: { id: notification.id },
    data: {
      deliveryStatus,
      deliveryError: result.errors.length > 0 ? result.errors.slice(0, 3).join(" | ") : null,
      sentAt: result.successCount > 0 ? new Date() : null,
    },
  });

  return {
    ok: result.successCount > 0,
    configured: result.configured,
    deviceCount: devices.length,
    successCount: result.successCount,
    failureCount: result.failureCount,
    errors: result.errors,
  };
}
