import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  mockSendEachForMulticast,
  mockPrisma,
} = vi.hoisted(() => ({
  mockSendEachForMulticast: vi.fn(),
  mockPrisma: {
    pushNotificationPreference: {
      findMany: vi.fn(),
    },
    notification: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    pushDevice: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    partner: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock("firebase-admin/app", () => ({
  cert: vi.fn((c) => c),
  getApps: vi.fn(() => [{ name: "test-app" }]),
  initializeApp: vi.fn(() => ({ name: "test-app" })),
}));

vi.mock("firebase-admin/messaging", () => ({
  getMessaging: vi.fn(() => ({
    sendEachForMulticast: mockSendEachForMulticast,
  })),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/permissions", () => ({
  hasPermission: vi.fn().mockResolvedValue(true),
}));

import { dispatchPartnerPushEvent, dispatchPushToUsers } from "@/modules/push/service";
import { isPushEventEnabledForUser } from "@/modules/push/preferences";
import { dispatchPartnerBroadcast } from "@/modules/push/broadcast";

describe("Push Notification System (FCM)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.FIREBASE_ADMIN_PROJECT_ID = "ecom-colab-test";
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL = "firebase-adminsdk@ecom-colab-test.iam.gserviceaccount.com";
    process.env.FIREBASE_ADMIN_PRIVATE_KEY = "-----BEGIN PRIVATE KEY-----\\ntest\\n-----END PRIVATE KEY-----";
  });

  it("respects disabled global and event-level push preferences", async () => {
    mockPrisma.pushNotificationPreference.findMany.mockResolvedValue([
      { preferenceKey: "global:push_enabled", enabled: false },
    ]);
    const allowedGlobalOff = await isPushEventEnabledForUser({
      userId: "admin_1",
      role: "SUPER_ADMIN",
      eventType: "ORDER_CREATED",
    });
    expect(allowedGlobalOff).toBe(false);

    mockPrisma.pushNotificationPreference.findMany.mockResolvedValue([
      { preferenceKey: "global:push_enabled", enabled: true },
      { preferenceKey: "role:ADMIN:ORDER_CREATED", enabled: false },
    ]);
    const allowedEventOff = await isPushEventEnabledForUser({
      userId: "admin_1",
      role: "SUPER_ADMIN",
      eventType: "ORDER_CREATED",
    });
    expect(allowedEventOff).toBe(false);
  });

  it("prevents duplicate notifications using idempotencyKey", async () => {
    mockPrisma.notification.findUnique.mockResolvedValueOnce({ id: "existing_notif_1" });

    const res = await dispatchPushToUsers(
      [{ id: "admin_1", role: "SUPER_ADMIN" }],
      {
        eventType: "ORDER_CREATED",
        title: "Nouvelle commande",
        body: "Commande #123",
        idempotencyKey: "order-created:ord_123:admin",
      },
    );

    expect(res.notifiedUsers).toBe(0);
    expect(mockPrisma.notification.create).not.toHaveBeenCalled();
    expect(mockSendEachForMulticast).not.toHaveBeenCalled();
  });

  it("delivers multicast push to multiple active devices and deactivates invalid tokens", async () => {
    mockPrisma.notification.findUnique.mockResolvedValue(null);
    mockPrisma.pushNotificationPreference.findMany.mockResolvedValue([]);
    mockPrisma.notification.create.mockResolvedValue({ id: "notif_1" });
    mockPrisma.pushDevice.findMany.mockResolvedValue([
      { fcmToken: "token_android_valid_1111111111111" },
      { fcmToken: "token_ios_expired_2222222222222" },
    ]);
    mockSendEachForMulticast.mockResolvedValue({
      successCount: 1,
      failureCount: 1,
      responses: [
        { success: true },
        {
          success: false,
          error: {
            code: "messaging/registration-token-not-registered",
            message: "Requested entity was not found.",
          },
        },
      ],
    });

    const res = await dispatchPushToUsers(
      [{ id: "admin_1", role: "SUPER_ADMIN" }],
      {
        eventType: "WITHDRAWAL_REQUESTED",
        title: "💰 Nouvelle demande de retrait",
        body: "Retrait de 250.000 DT",
        link: "/finance",
        idempotencyKey: "withdrawal-req:w_1",
      },
    );

    expect(res.notifiedUsers).toBe(1);
    expect(res.pushSentDevices).toBe(1);
    expect(res.pushFailedDevices).toBe(1);
    expect(mockSendEachForMulticast).toHaveBeenCalledTimes(1);
    expect(mockPrisma.pushDevice.updateMany).toHaveBeenCalledWith({
      where: { fcmToken: { in: ["token_ios_expired_2222222222222"] } },
      data: { isActive: false },
    });
    expect(mockPrisma.notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "notif_1" },
        data: expect.objectContaining({ deliveryStatus: "PARTIAL" }),
      }),
    );
  });

  it("strictly scopes partner push notifications to the owning partner userId", async () => {
    mockPrisma.partner.findUnique.mockResolvedValue({
      user: { id: "partner_user_A", role: "PARTNER", status: "ACTIVE" },
    });
    mockPrisma.notification.findUnique.mockResolvedValue(null);
    mockPrisma.pushNotificationPreference.findMany.mockResolvedValue([]);
    mockPrisma.notification.create.mockResolvedValue({ id: "notif_p_1" });
    mockPrisma.pushDevice.findMany.mockResolvedValue([
      { fcmToken: "partner_a_device_token_1234567890" },
    ]);
    mockSendEachForMulticast.mockResolvedValue({
      successCount: 1,
      failureCount: 0,
      responses: [{ success: true }],
    });

    await dispatchPartnerPushEvent("partner_A", {
      eventType: "ORDER_DELIVERED",
      title: "🚚 Commande livrée",
      body: "Votre commande #999 a été livrée.",
      link: "/mes-commandes/ord_999",
    });

    expect(mockPrisma.partner.findUnique).toHaveBeenCalledWith({
      where: { id: "partner_A" },
      select: { user: { select: { id: true, role: true, status: true } } },
    });
    expect(mockPrisma.pushDevice.findMany).toHaveBeenCalledWith({
      where: { userId: "partner_user_A", isActive: true },
      select: { fcmToken: true },
    });
  });

  it("fails gracefully without throwing when Firebase Admin credentials are missing", async () => {
    delete process.env.FIREBASE_ADMIN_PRIVATE_KEY;
    mockPrisma.notification.findUnique.mockResolvedValue(null);
    mockPrisma.pushNotificationPreference.findMany.mockResolvedValue([]);
    mockPrisma.notification.create.mockResolvedValue({ id: "notif_unconfigured" });
    mockPrisma.pushDevice.findMany.mockResolvedValue([
      { fcmToken: "token_device_12345678901234567890" },
    ]);

    const res = await dispatchPushToUsers(
      [{ id: "admin_1", role: "SUPER_ADMIN" }],
      {
        eventType: "ORDER_CREATED",
        title: "Nouvelle commande",
        body: "Commande #124",
      },
    );

    expect(res.notifiedUsers).toBe(1);
    expect(res.pushSentDevices).toBe(0);
    expect(res.pushFailedDevices).toBe(1);
    expect(mockPrisma.notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "notif_unconfigured" },
        data: expect.objectContaining({ deliveryStatus: "FAILED" }),
      }),
    );
  });

  it("respects partner category opt-outs while preserving mandatory account/security notifications", async () => {
    mockPrisma.pushNotificationPreference.findMany.mockResolvedValue([
      { preferenceKey: "user:partner_u1:PARTNER_CAT_ORDERS", enabled: false },
    ]);

    const orderEnabled = await isPushEventEnabledForUser({
      userId: "partner_u1",
      role: "PARTNER",
      eventType: "ORDER_CONFIRMED",
    });
    expect(orderEnabled).toBe(false);

    // Mandatory account status notification must NOT be silenced by optional preferences
    const mandatoryEnabled = await isPushEventEnabledForUser({
      userId: "partner_u1",
      role: "PARTNER",
      eventType: "PARTNER_SUSPENDED",
    });
    expect(mandatoryEnabled).toBe(true);
  });

  it("broadcasts targeted announcements only to matching partners with campaign idempotency", async () => {
    mockPrisma.partner.findMany.mockResolvedValue([
      {
        id: "p_1",
        displayName: "Partner One",
        code: "P001",
        user: { id: "u_p1", role: "PARTNER" },
      },
      {
        id: "p_2",
        displayName: "Partner Two",
        code: "P002",
        user: { id: "u_p2", role: "PARTNER" },
      },
    ]);
    mockPrisma.notification.findUnique.mockResolvedValue(null);
    mockPrisma.pushNotificationPreference.findMany.mockResolvedValue([]);
    mockPrisma.notification.create
      .mockResolvedValueOnce({ id: "bc_n1" })
      .mockResolvedValueOnce({ id: "bc_n2" });
    mockPrisma.pushDevice.findMany
      .mockResolvedValueOnce([{ fcmToken: "token_p1_12345678901234567890" }])
      .mockResolvedValueOnce([{ fcmToken: "token_p2_12345678901234567890" }]);
    mockSendEachForMulticast.mockResolvedValue({
      successCount: 1,
      failureCount: 0,
      responses: [{ success: true }],
    });

    const res = await dispatchPartnerBroadcast({
      campaignId: "camp-uuid-001",
      title: "🔥 Nouveau produit",
      body: "Découvrez notre nouvelle offre.",
      targetUrl: "/catalogue",
      audience: { mode: "SELECTED", partnerIds: ["p_1", "p_2"] },
      actorId: "admin_1",
    });

    expect(res.ok).toBe(true);
    expect(res.totalRecipients).toBe(2);
    expect(res.notifiedUsers).toBe(2);
    expect(res.pushSentDevices).toBe(2);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
  });
});
