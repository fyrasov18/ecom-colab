import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, mockNotifyMany, mockCheckRateLimit } = vi.hoisted(() => ({
  mockPrisma: {
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    partner: { findMany: vi.fn() },
    chatConversation: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    chatParticipant: { upsert: vi.fn(), updateMany: vi.fn() },
    chatMessage: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      count: vi.fn(),
    },
    chatSuspension: { upsert: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    chatReport: { create: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  },
  mockNotifyMany: vi.fn().mockResolvedValue({ count: 1 }),
  mockCheckRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 19, retryAfterSeconds: 0 }),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mockCheckRateLimit }));
vi.mock("@/modules/notifications/service", () => ({ notifyMany: mockNotifyMany }));

import {
  containsExternalUrl,
  countGraphemes,
  countNumericDigits,
  PHONE_NUMBER_OR_DIGITS_ERROR,
  validateChatMessageContent,
} from "@/modules/chat/validation";
import {
  assertConversationAccess,
  createChatReport,
  deleteChatMessagePermanent,
  deleteConversationPermanent,
  getOrCreatePrivateConversation,
  listChatReports,
  markConversationAsRead,
  reviewChatReport,
  sendChatMessage,
  sendDirectChatBroadcast,
  togglePinChatMessage,
  updateGroupMembers,
} from "@/modules/chat/service";
import { requireChatActor, type ChatActor } from "@/modules/chat/auth";
import { auth } from "@/lib/auth";

const adminActor: ChatActor = {
  userId: "admin_1",
  role: "SUPER_ADMIN",
  isAdmin: true,
  displayName: "Admin Principal",
  partnerId: null,
};

const partnerActorA: ChatActor = {
  userId: "partner_u_a",
  role: "PARTNER",
  isAdmin: false,
  displayName: "Partner Alpha",
  partnerId: "p_a",
};

describe("Chat System Validation, Security & Messaging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts Unicode grapheme clusters accurately and enforces 500-grapheme limit", () => {
    const familyEmoji = "👨‍👩‍👧‍👦";
    expect(countGraphemes(familyEmoji)).toBe(1);

    const exact500 = familyEmoji.repeat(500);
    expect(validateChatMessageContent(exact500).ok).toBe(true);

    const over500 = familyEmoji.repeat(501);
    const res = validateChatMessageContent(over500);
    expect(res.ok).toBe(false);
  });

  it("rejects empty and whitespace-only messages", () => {
    expect(validateChatMessageContent("").ok).toBe(false);
    expect(validateChatMessageContent("   \n\t  ").ok).toBe(false);
  });

  it("blocks external URLs (http, https, www, bare domains)", () => {
    expect(containsExternalUrl("Visit https://example.com/promo")).toBe(true);
    expect(containsExternalUrl("Check http://test.tn")).toBe(true);
    expect(containsExternalUrl("Go to www.google.com")).toBe(true);
    expect(containsExternalUrl("Click bit.ly/abc123")).toBe(true);
    expect(validateChatMessageContent("Bonjour 👍🚀").ok).toBe(true);
  });

  it("blocks phone numbers and messages exceeding 3 numeric digits (including Arabic-Indic)", () => {
    const rejectedCases = [
      "+21625123456",
      "23123456",
      "23 123 456",
      "23-123-456",
      "23.123.456",
      "Call me at 23 123 456",
      "٢٣١٢٣٤٥٦",
      "اتصل بي ٢٣ ١٢٣ ٤٥٦",
      "1234",
    ];

    for (const sample of rejectedCases) {
      const res = validateChatMessageContent(sample);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe(PHONE_NUMBER_OR_DIGITS_ERROR);
      }
    }

    expect(countNumericDigits("السعر ٢٥٠ دينار")).toBe(3);
    expect(validateChatMessageContent("Hello").ok).toBe(true);
    expect(validateChatMessageContent("Price: 250 DT").ok).toBe(true);
    expect(validateChatMessageContent("Delivery in 2 days").ok).toBe(true);
    expect(validateChatMessageContent("السعر ٢٥٠ دينار").ok).toBe(true);
  });

  it("enforces the 3-digit limit equally for Admins, Super Admins, and Broadcasts", async () => {
    mockPrisma.chatConversation.findUnique.mockResolvedValue({
      id: "conv_priv_1",
      type: "PRIVATE",
      isDisabled: false,
      privateAdminId: "admin_1",
      privatePartnerId: "partner_u_a",
      participants: [
        { userId: "admin_1", isActive: true },
        { userId: "partner_u_a", isActive: true },
      ],
    });

    await expect(
      sendChatMessage(adminActor, "conv_priv_1", { content: "Call +21625123456" }),
    ).rejects.toThrow(PHONE_NUMBER_OR_DIGITS_ERROR);

    await expect(
      sendDirectChatBroadcast(adminActor, {
        content: "Contactez 23 123 456",
        allActivePartners: true,
      }),
    ).rejects.toThrow(PHONE_NUMBER_OR_DIGITS_ERROR);
  });

  it("blocks Partner-to-Partner private conversations", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "partner_u_b",
      role: "PARTNER",
      status: "ACTIVE",
      partner: { id: "p_b", status: "ACTIVE" },
    });

    await expect(
      getOrCreatePrivateConversation(partnerActorA, "partner_u_b"),
    ).rejects.toThrow(/partenaires sont interdites/i);
  });

  it("blocks Partner access to another Partner's private chat or removed group", async () => {
    mockPrisma.chatConversation.findUnique.mockResolvedValue({
      id: "conv_private_b",
      type: "PRIVATE",
      isDisabled: false,
      privateAdminId: "admin_1",
      privatePartnerId: "partner_u_b",
      participants: [{ userId: "admin_1", isActive: true }],
    });

    await expect(
      assertConversationAccess(partnerActorA, "conv_private_b"),
    ).rejects.toThrow(/Accès refusé/);

    // Admin has full visibility over all private conversations
    const conv = await assertConversationAccess(adminActor, "conv_private_b");
    expect(conv.id).toBe("conv_private_b");
  });

  it("blocks sending messages in a disabled (Read-Only) group", async () => {
    mockPrisma.chatConversation.findUnique.mockResolvedValue({
      id: "grp_disabled",
      type: "SPECIALIZED_GROUP",
      isDisabled: true,
      participants: [{ userId: "admin_1", isActive: true }],
    });

    await expect(
      sendChatMessage(adminActor, "grp_disabled", { content: "Test" }),
    ).rejects.toThrow(/lecture seule/i);
  });

  it("enforces Admin-only permanent message deletion and pin/unpin", async () => {
    await expect(
      deleteChatMessagePermanent(partnerActorA, "msg_1"),
    ).rejects.toThrow(/administrateurs/i);

    await expect(
      togglePinChatMessage(partnerActorA, "msg_1", true),
    ).rejects.toThrow(/administrateurs/i);

    mockPrisma.chatMessage.findUnique.mockResolvedValue({
      id: "msg_1",
      conversationId: "conv_1",
    });
    mockPrisma.chatMessage.delete.mockResolvedValue({ id: "msg_1" });

    const delRes = await deleteChatMessagePermanent(adminActor, "msg_1");
    expect(delRes.ok).toBe(true);
    expect(mockPrisma.chatMessage.delete).toHaveBeenCalledWith({
      where: { id: "msg_1" },
    });
  });

  it("sends message with in-app-only notification (never FCM push)", async () => {
    mockPrisma.chatConversation.findUnique.mockResolvedValue({
      id: "conv_priv_1",
      type: "PRIVATE",
      isDisabled: false,
      privateAdminId: "admin_1",
      privatePartnerId: "partner_u_a",
      participants: [
        { userId: "admin_1", isActive: true },
        { userId: "partner_u_a", isActive: true },
      ],
    });
    const now = new Date();
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: typeof mockPrisma) => Promise<unknown>) =>
      cb({
        ...mockPrisma,
        chatMessage: {
          ...mockPrisma.chatMessage,
          create: vi.fn().mockResolvedValue({
            id: "msg_new",
            conversationId: "conv_priv_1",
            senderId: "partner_u_a",
            content: "Bonjour Admin 👋",
            replyTo: null,
            mentionedUserIds: [],
            isPinned: false,
            isBroadcast: false,
            createdAt: now,
            sender: {
              id: "partner_u_a",
              firstName: "Partner",
              lastName: "Alpha",
              role: "PARTNER",
              partner: { displayName: "Partner Alpha" },
            },
          }),
        },
        chatConversation: {
          ...mockPrisma.chatConversation,
          update: vi.fn().mockResolvedValue({}),
        },
        chatParticipant: {
          ...mockPrisma.chatParticipant,
          upsert: vi.fn().mockResolvedValue({}),
        },
      }),
    );

    const msg = await sendChatMessage(partnerActorA, "conv_priv_1", {
      content: "Bonjour Admin 👋",
    });
    expect(msg.id).toBe("msg_new");
    expect(mockNotifyMany).toHaveBeenCalledTimes(1);
  });

  it("records read receipts via markConversationAsRead", async () => {
    mockPrisma.chatConversation.findUnique.mockResolvedValue({
      id: "conv_priv_1",
      type: "PRIVATE",
      isDisabled: false,
      privateAdminId: "admin_1",
      privatePartnerId: "partner_u_a",
      participants: [{ userId: "partner_u_a", isActive: true }],
    });
    mockPrisma.chatParticipant.upsert.mockResolvedValue({});

    await markConversationAsRead(partnerActorA, "conv_priv_1", "msg_99");
    expect(mockPrisma.chatParticipant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          conversationId_userId: { conversationId: "conv_priv_1", userId: "partner_u_a" },
        },
        update: expect.objectContaining({ lastReadMessageId: "msg_99" }),
      }),
    );
  });

  it("enforces group membership access revocation and protects Global Group from deletion", async () => {
    await expect(
      updateGroupMembers(partnerActorA, "grp_1", { removeUserIds: ["partner_u_b"] }),
    ).rejects.toThrow(/administrateurs/i);

    mockPrisma.chatConversation.findUnique.mockResolvedValue({
      id: "grp_1",
      type: "SPECIALIZED_GROUP",
    });
    mockPrisma.chatParticipant.updateMany.mockResolvedValue({ count: 1 });
    await updateGroupMembers(adminActor, "grp_1", { removeUserIds: ["partner_u_b"] });
    expect(mockPrisma.chatParticipant.updateMany).toHaveBeenCalledWith({
      where: { conversationId: "grp_1", userId: { in: ["partner_u_b"] } },
      data: { isActive: false },
    });

    mockPrisma.chatConversation.findUnique.mockResolvedValue({
      id: "global_1",
      type: "GLOBAL_GROUP",
    });
    await expect(
      deleteConversationPermanent(adminActor, "global_1"),
    ).rejects.toThrow(/Groupe Global/i);
  });

  it("sends direct broadcast to active partners with in-app notification only", async () => {
    mockPrisma.partner.findMany.mockResolvedValue([
      { userId: "partner_u_a" },
      { userId: "partner_u_b" },
    ]);
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "partner_u_a",
      role: "PARTNER",
      status: "ACTIVE",
      partner: { id: "p_a", status: "ACTIVE" },
    });
    mockPrisma.chatConversation.upsert.mockResolvedValue({ id: "conv_bc" });
    mockPrisma.chatParticipant.upsert.mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: typeof mockPrisma) => Promise<unknown>) =>
      cb(mockPrisma),
    );
    mockPrisma.chatMessage.create.mockResolvedValue({ id: "bc_msg" });
    mockPrisma.chatConversation.update.mockResolvedValue({});

    const res = await sendDirectChatBroadcast(adminActor, {
      content: "Nouveau tarif disponible",
      allActivePartners: true,
    });
    expect(res.ok).toBe(true);
    expect(res.sentCount).toBe(2);
    expect(mockNotifyMany).toHaveBeenCalledTimes(1);
  });

  it("enforces Admin-only report review while allowing participants to file reports", async () => {
    mockPrisma.chatConversation.findUnique.mockResolvedValue({
      id: "conv_priv_1",
      type: "PRIVATE",
      isDisabled: false,
      privateAdminId: "admin_1",
      privatePartnerId: "partner_u_a",
      participants: [{ userId: "partner_u_a", isActive: true }],
    });
    mockPrisma.chatReport.create.mockResolvedValue({ id: "rep_1", status: "OPEN" });

    const rep = await createChatReport(partnerActorA, {
      conversationId: "conv_priv_1",
      messageId: "msg_1",
      reportedUserId: "admin_1",
      reason: "Comportement inapproprié",
    });
    expect(rep.id).toBe("rep_1");

    await expect(listChatReports(partnerActorA)).rejects.toThrow(/administrateurs/i);
    await expect(
      reviewChatReport(partnerActorA, "rep_1", { status: "RESOLVED" }),
    ).rejects.toThrow(/administrateurs/i);

    mockPrisma.chatReport.update.mockResolvedValue({ id: "rep_1", status: "RESOLVED" });
    const reviewed = await reviewChatReport(adminActor, "rep_1", { status: "RESOLVED" });
    expect(reviewed.status).toBe("RESOLVED");
  });

  it("blocks suspended partners and auto-expires elapsed temporary Chat suspensions", async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: "partner_u_a" } } as never);

    // Active permanent suspension -> blocked
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "partner_u_a",
      role: "PARTNER",
      status: "ACTIVE",
      firstName: "Partner",
      lastName: "Alpha",
      partner: { id: "p_a", status: "ACTIVE", displayName: "Partner Alpha" },
      chatSuspension: {
        id: "susp_1",
        type: "PERMANENT",
        reason: "Spam",
        expiresAt: null,
        isActive: true,
      },
    });
    await expect(requireChatActor()).rejects.toThrow(/suspendu/i);

    // Expired temporary suspension -> auto-restored
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "partner_u_a",
      role: "PARTNER",
      status: "ACTIVE",
      firstName: "Partner",
      lastName: "Alpha",
      partner: { id: "p_a", status: "ACTIVE", displayName: "Partner Alpha" },
      chatSuspension: {
        id: "susp_2",
        type: "TEMPORARY",
        reason: "Cooldown",
        expiresAt: new Date(Date.now() - 60_000),
        isActive: true,
      },
    });
    mockPrisma.chatSuspension.update.mockResolvedValueOnce({ id: "susp_2", isActive: false });
    const actor = await requireChatActor();
    expect(actor.userId).toBe("partner_u_a");
    expect(mockPrisma.chatSuspension.update).toHaveBeenCalledWith({
      where: { id: "susp_2" },
      data: { isActive: false },
    });
  });
});
