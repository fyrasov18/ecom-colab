import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { createOrder } from "@/modules/orders/create";
import { changeOrderStatus } from "@/modules/orders/status";
import {
  claimConfirmationOrder,
  confirmServiceOrder,
} from "@/modules/confirmation/service";
import {
  ConfirmationPricingError,
  getConfirmationPricing,
  updateConfirmationPricing,
} from "@/modules/confirmation/pricing";
import { settleDueEarnings } from "@/modules/finance/ledger";
import { deriveWalletBalances } from "@/modules/finance/rules";
import { hasPermission } from "@/lib/permissions";
import { SETTING_KEYS } from "@/modules/settings/defaults";

const prisma = new PrismaClient();
const stamp = Date.now();

let adminId = "";
let agentId = "";
let partnerUserId = "";
let partnerId = "";
let productId = "";
let counter = 0;
const createdOrderIds: string[] = [];

const PRICING_KEYS = [
  SETTING_KEYS.CONFIRMATION_SERVICE_FEE,
  SETTING_KEYS.CONFIRMATION_AGENT_EARNING,
  SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE,
  SETTING_KEYS.CONFIRMATION_PRICING_VERSION,
];

async function makeServiceOrder() {
  counter += 1;
  const order = await createOrder(
    {
      productId,
      quantity: 1,
      sellingPrice: 41,
      customerFullName: `Pricing Int ${stamp}-${counter}`,
      phone: `52${String(100000 + counter).slice(-6)}`,
      governorate: "Tunis",
      city: "La Marsa",
      address: `${counter} Rue Pricing`,
      notes: "",
      confirmationMethod: "PLATFORM_SERVICE",
    } as never,
    { partnerId, actorId: partnerUserId },
  );
  createdOrderIds.push(order.id);
  return order;
}

describe("Dynamic Confirmation Pricing — Real PostgreSQL Integration", () => {
  beforeAll(async () => {
    // Ensure clean pricing baseline (1.200 / 1.000 / 0.200)
    await prisma.systemSetting.deleteMany({ where: { key: { in: PRICING_KEYS } } });

    const passwordHash = await bcrypt.hash("TestPass123!", 10);
    const admin = await prisma.user.create({
      data: {
        email: `pricing-admin-${stamp}@test.local`,
        passwordHash,
        firstName: "Pricing",
        lastName: "Admin",
        role: "SUPER_ADMIN",
        status: "ACTIVE",
      },
    });
    adminId = admin.id;

    const agent = await prisma.user.create({
      data: {
        email: `pricing-agent-${stamp}@test.local`,
        passwordHash,
        firstName: "Pricing",
        lastName: "Agent",
        role: "CONFIRMATION_AGENT",
        status: "ACTIVE",
      },
    });
    agentId = agent.id;

    const pUser = await prisma.user.create({
      data: {
        email: `pricing-partner-${stamp}@test.local`,
        passwordHash,
        firstName: "Pricing",
        lastName: "Partner",
        role: "PARTNER",
        status: "ACTIVE",
      },
    });
    partnerUserId = pUser.id;

    const partner = await prisma.partner.create({
      data: {
        userId: pUser.id,
        displayName: `Pricing Partner ${stamp}`,
        code: `PRC${String(stamp).slice(-6)}`,
        status: "ACTIVE",
      },
    });
    partnerId = partner.id;

    const prod = await prisma.product.create({
      data: {
        name: `Pricing Prod ${stamp}`,
        slug: `pricing-prod-${stamp}`,
        sku: `SKU-PRC-${stamp}`,
        purchaseCost: 20,
        packagingCost: 3,
        deliveryCost: 7,
        sellingPrice: 41,
        stockQuantity: 200,
        status: "ACTIVE",
        commissionType: "PERCENTAGE",
        commissionValue: 40,
      },
    });
    productId = prod.id;

    await prisma.partnerProduct.create({
      data: { partnerId, productId: prod.id, status: "ACTIVE" },
    });
  });

  afterAll(async () => {
    await prisma.systemSetting.deleteMany({ where: { key: { in: PRICING_KEYS } } });

    if (createdOrderIds.length > 0) {
      await prisma.confirmationLiabilityRecovery.deleteMany({
        where: { liability: { orderId: { in: createdOrderIds } } },
      });
      await prisma.confirmationLiability.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.confirmationAgentLedger.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.financialTransaction.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.confirmationCallAttempt.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.orderStatusHistory.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.orderItem.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (partnerId) {
      await prisma.financialTransaction.deleteMany({ where: { partnerId } });
      await prisma.partnerProduct.deleteMany({ where: { partnerId } });
      await prisma.wallet.deleteMany({ where: { partnerId } });
      await prisma.customer.deleteMany({ where: { ownerPartnerId: partnerId } });
      await prisma.partner.deleteMany({ where: { id: partnerId } });
    }
    const userIds = [adminId, agentId, partnerUserId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.$disconnect();
  });

  it("Scenarios A, B, C, D, H, I, J: captures creation snapshot, preserves old orders after price change, confirms each with its own snapshot, and reconciles ledger", async () => {
    // Scenario A: Order 1 created under 1.200 / 1.000 / 0.200
    const o1 = await makeServiceOrder();
    expect(o1.confirmationFee.toFixed(3)).toBe("1.200");
    expect(o1.confirmationAgentEarning.toFixed(3)).toBe("1.000");
    expect(o1.confirmationPlatformRevenue.toFixed(3)).toBe("0.200");

    // Admin updates pricing to 1.500 / 1.200 / 0.300
    const updated = await updateConfirmationPricing(adminId, {
      serviceFee: "1.500",
      agentEarning: "1.200",
      platformRevenue: "0.300",
      reason: "Révision tarifaire T4",
    });
    expect(updated.changed).toBe(true);
    expect(updated.config.version).toBe(2);

    // AuditLog created
    const audit = await prisma.auditLog.findFirst({
      where: { action: "CONFIRMATION_PRICING_UPDATED", actorId: adminId },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();

    // Scenario B: Order 2 created under 1.500 / 1.200 / 0.300
    const o2 = await makeServiceOrder();
    expect(o2.confirmationFee.toFixed(3)).toBe("1.500");
    expect(o2.confirmationAgentEarning.toFixed(3)).toBe("1.200");
    expect(o2.confirmationPlatformRevenue.toFixed(3)).toBe("0.300");

    // Scenario C: Confirm Order 1 AFTER pricing changed -> MUST use 1.200 / 1.000 / 0.200
    await claimConfirmationOrder({ orderId: o1.id }, { id: agentId, role: "CONFIRMATION_AGENT" });
    await confirmServiceOrder({ orderId: o1.id }, { id: agentId, role: "CONFIRMATION_AGENT" });

    // Scenario J: Repeated confirmation attempt does not duplicate entries
    await expect(
      confirmServiceOrder({ orderId: o1.id }, { id: agentId, role: "CONFIRMATION_AGENT" }),
    ).rejects.toThrow();

    const l1 = await prisma.confirmationLiability.findUniqueOrThrow({ where: { orderId: o1.id } });
    expect(l1.originalFee.toFixed(3)).toBe("1.200");
    const a1 = await prisma.confirmationAgentLedger.findUniqueOrThrow({
      where: { idempotencyKey: `confirmation-earning:order:${o1.id}` },
    });
    expect(a1.amount.toFixed(3)).toBe("1.000");
    expect(a1.platformRevenue.toFixed(3)).toBe("0.200");

    // Scenario D: Confirm Order 2 -> MUST use 1.500 / 1.200 / 0.300
    await claimConfirmationOrder({ orderId: o2.id }, { id: agentId, role: "CONFIRMATION_AGENT" });
    await confirmServiceOrder({ orderId: o2.id }, { id: agentId, role: "CONFIRMATION_AGENT" });

    const l2 = await prisma.confirmationLiability.findUniqueOrThrow({ where: { orderId: o2.id } });
    expect(l2.originalFee.toFixed(3)).toBe("1.500");
    const a2 = await prisma.confirmationAgentLedger.findUniqueOrThrow({
      where: { idempotencyKey: `confirmation-earning:order:${o2.id}` },
    });
    expect(a2.amount.toFixed(3)).toBe("1.200");
    expect(a2.platformRevenue.toFixed(3)).toBe("0.300");

    // Scenario H & I: Deliver & settle both -> Wallet & Agent Ledger reconcile
    for (const oid of [o1.id, o2.id]) {
      for (const st of ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "DELIVERED"] as const) {
        await changeOrderStatus({ orderId: oid, to: st, actorId: adminId, role: "SUPER_ADMIN" });
      }
    }
    await settleDueEarnings({ forceAll: true });

    const ftRows = await prisma.financialTransaction.findMany({
      where: { partnerId },
      select: { type: true, status: true, amount: true, idempotencyKey: true },
    });
    const bal = deriveWalletBalances(ftRows);
    const grossSum = Number(o1.grossPartnerEarning ?? 0) + Number(o2.grossPartnerEarning ?? 0);
    expect(bal.availableBalance.toFixed(3)).toBe((grossSum - 1.2 - 1.5).toFixed(3));
    expect(bal.totalEarned.toFixed(3)).toBe((grossSum - 1.2 - 1.5).toFixed(3));
  });

  it("Scenarios E, F, G & Legacy Order: rejects invalid splits, unauthorized roles, corrupted config, and zero-snapshot legacy orders", async () => {
    // Scenario E: Invalid split
    await expect(
      updateConfirmationPricing(adminId, {
        serviceFee: "1.800",
        agentEarning: "1.000",
        platformRevenue: "0.200",
        reason: "Split invalide",
      }),
    ).rejects.toThrow();

    const current = await getConfirmationPricing();
    expect(current.serviceFee.toFixed(3)).toBe("1.500");

    // Scenario F & G: Partner and Confirmation Agent lack MANAGE_CONTRIBUTION_SETTINGS
    expect(
      await hasPermission({ id: partnerUserId, role: "PARTNER" }, "MANAGE_CONTRIBUTION_SETTINGS"),
    ).toBe(false);
    expect(
      await hasPermission(
        { id: agentId, role: "CONFIRMATION_AGENT" },
        "MANAGE_CONTRIBUTION_SETTINGS",
      ),
    ).toBe(false);

    // Legacy order with 0.000 / 0.000 / 0.000 snapshot fails safely
    const legacyOrder = await makeServiceOrder();
    await prisma.order.update({
      where: { id: legacyOrder.id },
      data: {
        confirmationFee: 0,
        confirmationAgentEarning: 0,
        confirmationPlatformRevenue: 0,
      },
    });
    await expect(
      confirmServiceOrder({ orderId: legacyOrder.id }, { id: agentId, role: "CONFIRMATION_AGENT" }),
    ).rejects.toThrow("Snapshot tarifaire manquant");

    // Partial/corrupted settings fail safely instead of silently falling back
    await prisma.systemSetting.delete({ where: { key: SETTING_KEYS.CONFIRMATION_AGENT_EARNING } });
    await expect(getConfirmationPricing()).rejects.toThrow(ConfirmationPricingError);
    // Restore valid config for Scenario K
    await updateConfirmationPricing(adminId, {
      serviceFee: "1.500",
      agentEarning: "1.200",
      platformRevenue: "0.300",
      reason: "Restauration test",
    }).catch(async () => {
      await prisma.systemSetting.deleteMany({ where: { key: { in: PRICING_KEYS } } });
    });
  });

  it("Scenario K: concurrent Admin pricing update and order creation always capture one coherent pricing version", async () => {
    await prisma.systemSetting.deleteMany({ where: { key: { in: PRICING_KEYS } } });

    const [updateRes, orderRes] = await Promise.allSettled([
      updateConfirmationPricing(adminId, {
        serviceFee: "1.800",
        agentEarning: "1.400",
        platformRevenue: "0.400",
        reason: "Mise à jour concurrente",
      }),
      makeServiceOrder(),
    ]);

    expect(updateRes.status).toBe("fulfilled");
    expect(orderRes.status).toBe("fulfilled");
    if (orderRes.status === "fulfilled") {
      const fee = Number(orderRes.value.confirmationFee);
      const agent = Number(orderRes.value.confirmationAgentEarning);
      const plat = Number(orderRes.value.confirmationPlatformRevenue);
      expect(fee).toBeGreaterThan(0);
      expect(fee).toBeCloseTo(agent + plat, 3);
    }
  });
});
