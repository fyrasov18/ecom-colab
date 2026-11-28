import { prisma } from "@/lib/prisma";

export async function registerPushDeviceForUser(input: {
  userId: string;
  fcmToken: string;
  deviceType: string;
  browser: string;
  userAgent?: string | null;
}) {
  return prisma.pushDevice.upsert({
    where: { fcmToken: input.fcmToken },
    create: {
      userId: input.userId,
      fcmToken: input.fcmToken,
      deviceType: input.deviceType,
      browser: input.browser,
      userAgent: input.userAgent ?? null,
      isActive: true,
      lastSeenAt: new Date(),
    },
    update: {
      userId: input.userId,
      deviceType: input.deviceType,
      browser: input.browser,
      userAgent: input.userAgent ?? null,
      isActive: true,
      lastSeenAt: new Date(),
    },
    select: {
      id: true,
      deviceType: true,
      browser: true,
      isActive: true,
      lastSeenAt: true,
      createdAt: true,
    },
  });
}

export async function deletePushDeviceForUser(
  userId: string,
  opts: { id?: string; fcmToken?: string },
) {
  const where = opts.id
    ? { id: opts.id, userId }
    : { fcmToken: opts.fcmToken!, userId };
  return prisma.pushDevice.deleteMany({ where });
}

export async function deletePushDeviceAdmin(deviceId: string) {
  return prisma.pushDevice.deleteMany({
    where: { id: deviceId },
  });
}

export async function listUserPushDevices(userId: string) {
  return prisma.pushDevice.findMany({
    where: { userId },
    orderBy: { lastSeenAt: "desc" },
  });
}

export async function listAllPushDevicesAdmin(limit = 100) {
  return prisma.pushDevice.findMany({
    orderBy: { lastSeenAt: "desc" },
    take: limit,
    include: {
      user: {
        select: { firstName: true, lastName: true, email: true, role: true },
      },
    },
  });
}

export async function listPushNotificationHistoryAdmin(limit = 60) {
  return prisma.notification.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    include: {
      user: {
        select: { firstName: true, lastName: true, email: true },
      },
    },
  });
}
