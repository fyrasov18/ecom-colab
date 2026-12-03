import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { createOrder, OrderError } from "@/modules/orders/create";
import { changeOrderStatus, StatusError } from "@/modules/orders/status";
import { getPartnerOrder } from "@/modules/orders/queries";
import {
  calculateOrderContribution,
  resolveContributionRate,
} from "@/modules/finance/contribution-engine";
import { getConfirmationPricing } from "@/modules/confirmation/pricing";
import { getGlobalCommission, getMinOrderContribution } from "@/modules/settings/service";
import { d } from "@/lib/money";

const prisma = new PrismaClient();
const stamp = Date.now();

let adminId = "";
let partnerAId = "";
let partnerAUserId = "";
let partnerBId = "";
let productId = "";
let outsiderProductId = "";

function orderInput(overrides: Record<string, unknown> = {}) {
  return {
    productId,
    quantity: 2,
    sellingPrice: 60,
    customerFullName: "Ahmed Ben Ali",
    phone: "22333444",
    governorate: "Tunis",
    city: "Ariana",
    address: "10 rue de Paris",
    notes: "",
    confirmed: "on",
    ...overrides,
  } as never;
}

beforeAll(async () => {
  const hash = bcrypt.hashSync("Test1234!", 4);
  const admin = await prisma.user.create({
    data: {
      email: `int-admin-${stamp}@test.local`,
      passwordHash: hash,
      firstName: "Int",
      lastName: "Admin",
      role: "ADMIN",
    },
  });
  adminId = admin.id;

  const userA = await prisma.user.create({
    data: {
      email: `int-partner-a-${stamp}@test.local`,
      passwordHash: hash,
      firstName: "Partner",
      lastName: "A",
      role: "PARTNER",
    },
  });
  const partnerA = await prisma.partner.create({
    data: {
      userId: userA.id,
      code: `IA${stamp}`,
      displayName: "Integration Partner A",
    },
  });
  partnerAId = partnerA.id;
  partnerAUserId = userA.id;

  const userB = await prisma.user.create({
    data: {
      email: `int-partner-b-${stamp}@test.local`,
      passwordHash: hash,
      firstName: "Partner",
      lastName: "B",
      role: "PARTNER",
    },
  });
  const partnerB = await prisma.partner.create({
    data: {
      userId: userB.id,
      code: `IB${stamp}`,
      displayName: "Integration Partner B",
    },
  });
  partnerBId = partnerB.id;

  const product = await prisma.product.create({
    data: {
      name: `Integration Product ${stamp}`,
      slug: `integration-product-${stamp}`,
      purchaseCost: 20,
      packagingCost: 1,
      deliveryCost: 7,
      sellingPrice: 50,
      stockQuantity: 100,
      lowStockThreshold: 5,
      status: "ACTIVE",
    },
  });
  productId = product.id;

  const outsiderProduct = await prisma.product.create({
    data: {
      name: `Outsider Product ${stamp}`,
      slug: `outsider-product-${stamp}`,
      purchaseCost: 10,
      packagingCost: 1,
      deliveryCost: 5,
      sellingPrice: 40,
      stockQuantity: 50,
      status: "ACTIVE",
    },
  });
  outsiderProductId = outsiderProduct.id;

  await prisma.partnerProduct.create({
    data: { partnerId: partnerAId, productId },
  });
});

afterAll(async () => {
  // Cleanup in FK-safe order. The ledger is immutable and has no cascade, so
  // any partner that earned (DELIVERED orders) must be cleared first.
  const partnerIds = [partnerAId, partnerBId];
  await prisma.financialTransaction.deleteMany({
    where: { partnerId: { in: partnerIds } },
  });
  await prisma.withdrawal.deleteMany({ where: { partnerId: { in: partnerIds } } });
  await prisma.wallet.deleteMany({ where: { partnerId: { in: partnerIds } } });
  await prisma.order.deleteMany({ where: { partnerId: { in: partnerIds } } });
  await prisma.customer.deleteMany({ where: { ownerPartnerId: { in: partnerIds } } });
  await prisma.partnerProduct.deleteMany({
    where: { partnerId: { in: partnerIds } },
  });
  await prisma.product.deleteMany({ where: { id: { in: [productId, outsiderProductId] } } });
  await prisma.partner.deleteMany({ where: { id: { in: [partnerAId, partnerBId] } } });
  await prisma.user.deleteMany({ where: { id: { in: [adminId, partnerAUserId] } } });
  await prisma.user.deleteMany({ where: { email: { contains: `int-partner-b-${stamp}` } } });
  await prisma.$disconnect();
});

describe("Order lifecycle integration (spec §33)", () => {
  let orderId = "";

  it("#1 partner creates a CONFIRMED order with a frozen snapshot", async () => {
    const before = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    const order = await createOrder(orderInput(), {
      partnerId: partnerAId,
      actorId: partnerAUserId,
    });
    orderId = order.id;

    expect(order.status).toBe("CONFIRMED");
    expect(order.partnerConfirmedAt).not.toBeNull();
    expect(order.orderNumber).toBeGreaterThan(1000);

    // The snapshot is derived from the PRODUCT price (50 × 2), never from the
    // `sellingPrice` the caller sends — a partner cannot inflate their earning.
    // revenue 100 − product 40 − packaging 2 − delivery 7 = 51
    expect(order.unitSellingPrice.toFixed(3)).toBe("50.000");
    expect(order.contribution.toFixed(3)).toBe("51.000");
    // Partner default commission =60% (model default)
    expect(order.partnerEarning.toFixed(3)).toBe("30.600");
    expect(order.platformShare.toFixed(3)).toBe("20.400");
    expect(order.partnerEarning.plus(order.platformShare).toFixed(3)).toBe(
      order.contribution.toFixed(3),
    );

    const after = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(after.stockQuantity).toBe(before.stockQuantity - 2);

    const history = await prisma.orderStatusHistory.findFirst({
      where: { orderId: order.id },
    });
    expect(history?.newStatus).toBe("CONFIRMED");
    expect(history?.reason).toContain("Je confirme que le client a accepté");
  });

  it("#1b ignores a client-supplied sellingPrice (price tampering)", async () => {
    // Spec §42/§47: never trust client-supplied money. A partner posting
    // sellingPrice: 9999 must still be billed at the product price, so they
    // cannot manufacture a fake profit pool / earning for themselves.
    const order = await createOrder(
      orderInput({ sellingPrice: 9999, phone: "22998877" }),
      { partnerId: partnerAId, actorId: partnerAUserId },
    );

    expect(order.unitSellingPrice.toFixed(3)).toBe("50.000");
    // 50 × 2 = 100 revenue − 40 product − 2 packaging − 7 delivery = 51
    expect(order.contribution.toFixed(3)).toBe("51.000");
    // A tampered price must not produce a bigger earning than the real one.
    expect(Number(order.partnerEarning.toFixed(3))).toBe(30.6);

    await prisma.order.delete({ where: { id: order.id } });
  });

  it("#2 REJECTS creation without the confirmation checkbox", async () => {
    await expect(
      createOrder(orderInput({ confirmed: undefined }) as never, {
        partnerId: partnerAId,
        actorId: partnerAUserId,
      }),
    ).rejects.toThrow();
  });

  it("dedups customers by phone within the partner", async () => {
    const second = await createOrder(
      orderInput({ customerFullName: "Ahmed B. Ali (maj)" }) as never,
      { partnerId: partnerAId, actorId: partnerAUserId },
    );
    const first = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { customerId: true },
    });
    expect(second.customerId).toBe(first.customerId);
    const count = await prisma.customer.count({
      where: { ownerPartnerId: partnerAId, phone: "22333444" },
    });
    expect(count).toBe(1);
    await prisma.order.delete({ where: { id: second.id } });
  });

  it("#3 partner B cannot read partner A's order (ownership in query)", async () => {
    const stolen = await getPartnerOrder(partnerBId, orderId);
    expect(stolen).toBeNull();
    const own = await getPartnerOrder(partnerAId, orderId);
    expect(own).not.toBeNull();
  });

  it("#3 partner B cannot order a product not assigned to them", async () => {
    await expect(
      createOrder(orderInput({ productId: outsiderProductId }) as never, {
        partnerId: partnerBId,
        actorId: partnerBId,
      }),
    ).rejects.toThrow(OrderError);
  });

  it("#4 admin validates; history + audit recorded", async () => {
    const updated = await changeOrderStatus({
      orderId,
      to: "VALIDATED",
      actorId: adminId,
      role: "ADMIN",
    });
    expect(updated.status).toBe("VALIDATED");
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: orderId, action: "ORDER_STATUS_CHANGED" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
  });

  it("#5 transitions are enforced server-side", async () => {
    await expect(
      changeOrderStatus({ orderId, to: "SHIPPED", actorId: adminId, role: "ADMIN" }),
    ).rejects.toThrow(StatusError);
    await expect(
      changeOrderStatus({
        orderId,
        to: "PREPARING",
        actorId: partnerAUserId,
        role: "PARTNER",
      }),
    ).rejects.toThrow(StatusError);
    await expect(
      changeOrderStatus({ orderId, to: "ON_HOLD", actorId: adminId, role: "ADMIN" }),
    ).rejects.toThrow("motif");
    await changeOrderStatus({
      orderId,
      to: "ON_HOLD",
      actorId: adminId,
      role: "ADMIN",
      reason: "test hold",
    });
    const resumed = await changeOrderStatus({
      orderId,
      to: "VALIDATED",
      actorId: adminId,
      role: "ADMIN",
    });
    expect(resumed.status).toBe("VALIDATED");
    expect(resumed.statusBeforeHold).toBeNull();
  });

  it("#14 product cost changes never alter a historical snapshot", async () => {
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const before = order.productCost.toFixed(3);
    expect(before).toBe("40.000"); // qty2 ×20 DT
    await prisma.product.update({
      where: { id: productId },
      data: { purchaseCost: 99.999 },
    });
    const after = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(after.productCost.toFixed(3)).toBe(before);
    await prisma.product.update({
      where: { id: productId },
      data: { purchaseCost: 20 },
    });
  });

  it("cancellation restocks the product", async () => {
    const stockBefore = (
      await prisma.product.findUniqueOrThrow({ where: { id: productId } })
    ).stockQuantity;
    const o = await createOrder(orderInput({ quantity: 3 }) as never, {
      partnerId: partnerAId,
      actorId: partnerAUserId,
    });
    const mid = (
      await prisma.product.findUniqueOrThrow({ where: { id: productId } })
    ).stockQuantity;
    expect(mid).toBe(stockBefore - 3);

    await changeOrderStatus({
      orderId: o.id,
      to: "CANCELLED",
      actorId: adminId,
      role: "ADMIN",
      reason: "test cancel",
    });
    const stockAfter = (
      await prisma.product.findUniqueOrThrow({ where: { id: productId } })
    ).stockQuantity;
    expect(stockAfter).toBe(stockBefore);
    await prisma.order.delete({ where: { id: o.id } });
  });

  it("delivery freezes deliveredAt + settlementDueAt (+48h)", async () => {
    const o = await createOrder(orderInput({ phone: "99887766" }) as never, {
      partnerId: partnerAId,
      actorId: partnerAUserId,
    });
    for (const hop of ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY"] as const) {
      await changeOrderStatus({ orderId: o.id, to: hop, actorId: adminId, role: "ADMIN" });
    }
    const delivered = await changeOrderStatus({
      orderId: o.id,
      to: "DELIVERED",
      actorId: adminId,
      role: "ADMIN",
    });
    expect(delivered.deliveredAt).not.toBeNull();
    expect(delivered.settlementDueAt).not.toBeNull();
    const diff =
      (delivered.settlementDueAt!.getTime() - delivered.deliveredAt!.getTime()) /
      3_600_000;
    expect(Math.round(diff)).toBe(48);
    await prisma.order.delete({ where: { id: o.id } });
  });

  it("createOrder previewSnapshot integrity across PERFORMANCE_LEVEL, overrides, GLOBAL, and Confirmation Fee", async () => {
    const level = await prisma.performanceLevel.create({
      data: {
        name: `Starter-Int-${stamp}`,
        sharePercentage: 40,
        isActive: true,
        sortOrder: 99,
      },
    });
    const prevLevelId = (
      await prisma.partner.findUniqueOrThrow({ where: { id: partnerAId }, select: { performanceLevelId: true } })
    ).performanceLevelId;

    await prisma.partner.update({
      where: { id: partnerAId },
      data: { performanceLevelId: level.id, defaultCommissionValue: null },
    });

    const createdOrderIds: string[] = [];
    try {
      const [globalCommission, minContribution, pricing] = await Promise.all([
        getGlobalCommission(),
        getMinOrderContribution(),
        getConfirmationPricing(),
      ]);

      const buildPreviewSnapshot = (opts: {
        partnerProduct?: { commissionType: "PERCENTAGE" | "FIXED" | null; commissionValue: number | null };
        partner?: { commissionType: "PERCENTAGE" | "FIXED" | null; commissionValue: number | null };
        performanceLevel?: { id: string; name: string; sharePercentage: number; isActive: boolean } | null;
        overrideLevelId?: string | null;
        sellingPrice?: number;
      }) => {
        const rule = resolveContributionRate({
          partnerProduct: opts.partnerProduct,
          partner: opts.partner,
          performanceLevel: opts.performanceLevel,
          global: globalCommission,
        });
        return calculateOrderContribution({
          sellingPrice: opts.sellingPrice ?? 60,
          isCustomSellingPrice: (opts.sellingPrice ?? 60) !== 50,
          quantity: 2,
          purchaseCost: 20,
          packagingCost: 1,
          deliveryCost: 7,
          discount: 0,
          minContributionThreshold: minContribution,
          rateRule: {
            type: rule.type,
            rate: d(Number(rule.rate)),
            source: rule.source,
            performanceLevelId:
              opts.overrideLevelId !== undefined ? opts.overrideLevelId : rule.performanceLevelId,
            performanceLevelName: rule.performanceLevelName,
          },
        }).snapshot;
      };

      const levelObj = { id: level.id, name: level.name, sharePercentage: 40, isActive: true };

      // 1. PLATFORM_SERVICE with PERFORMANCE_LEVEL succeeds and preserves Confirmation Service Fee integrity
      const levelPreview = buildPreviewSnapshot({ performanceLevel: levelObj });
      const svcOrder = await createOrder(
        orderInput({
          confirmationMethod: "PLATFORM_SERVICE",
          confirmed: undefined,
          previewSnapshot: JSON.stringify(levelPreview),
        }) as never,
        { partnerId: partnerAId, actorId: partnerAUserId },
      );
      createdOrderIds.push(svcOrder.id);
      expect(svcOrder.commissionSource).toBe("PERFORMANCE_LEVEL");
      expect(svcOrder.confirmationMethod).toBe("PLATFORM_SERVICE");
      expect(svcOrder.confirmationFee.toFixed(3)).toBe(pricing.serviceFee.toFixed(3));
      expect(svcOrder.confirmationAgentEarning.toFixed(3)).toBe(pricing.agentEarning.toFixed(3));
      expect(svcOrder.confirmationPlatformRevenue.toFixed(3)).toBe(pricing.platformRevenue.toFixed(3));
      expect(svcOrder.grossPartnerEarning).not.toBeNull();
      expect(svcOrder.netPartnerEarning).not.toBeNull();
      expect(svcOrder.grossPartnerEarning!.toFixed(3)).toBe(
        d(svcOrder.netPartnerEarning!).plus(pricing.serviceFee).toFixed(3),
      );

      // 2. PARTNER confirmation with PERFORMANCE_LEVEL succeeds
      const partnerConfirmedOrder = await createOrder(
        orderInput({
          confirmationMethod: "PARTNER",
          confirmed: "on",
          previewSnapshot: JSON.stringify(levelPreview),
        }) as never,
        { partnerId: partnerAId, actorId: partnerAUserId },
      );
      createdOrderIds.push(partnerConfirmedOrder.id);
      expect(partnerConfirmedOrder.commissionSource).toBe("PERFORMANCE_LEVEL");
      expect(partnerConfirmedOrder.confirmationFee.toFixed(3)).toBe("0.000");

      // 3. Legitimately outdated Performance Level snapshot (null or wrong level ID) is rejected
      const stalePreview = buildPreviewSnapshot({ performanceLevel: levelObj, overrideLevelId: null });
      await expect(
        createOrder(
          orderInput({
            confirmationMethod: "PLATFORM_SERVICE",
            confirmed: undefined,
            previewSnapshot: JSON.stringify(stalePreview),
          }) as never,
          { partnerId: partnerAId, actorId: partnerAUserId },
        ),
      ).rejects.toThrow(OrderError);

      // 4. Changed financial configuration between Preview and Submit is rejected
      const changedPricePreview = buildPreviewSnapshot({ performanceLevel: levelObj, sellingPrice: 65 });
      await expect(
        createOrder(
          orderInput({
            sellingPrice: 60,
            confirmationMethod: "PLATFORM_SERVICE",
            confirmed: undefined,
            previewSnapshot: JSON.stringify(changedPricePreview),
          }) as never,
          { partnerId: partnerAId, actorId: partnerAUserId },
        ),
      ).rejects.toThrow(OrderError);

      // 5. PARTNER_PRODUCT override
      await prisma.partnerProduct.update({
        where: { partnerId_productId: { partnerId: partnerAId, productId } },
        data: { commissionType: "PERCENTAGE", commissionValue: 35 },
      });
      const ppPreview = buildPreviewSnapshot({
        partnerProduct: { commissionType: "PERCENTAGE", commissionValue: 35 },
        performanceLevel: levelObj,
      });
      const ppOrder = await createOrder(
        orderInput({
          confirmationMethod: "PLATFORM_SERVICE",
          confirmed: undefined,
          previewSnapshot: JSON.stringify(ppPreview),
        }) as never,
        { partnerId: partnerAId, actorId: partnerAUserId },
      );
      createdOrderIds.push(ppOrder.id);
      expect(ppOrder.commissionSource).toBe("PARTNER_PRODUCT");

      // 6. PARTNER override
      await prisma.partnerProduct.update({
        where: { partnerId_productId: { partnerId: partnerAId, productId } },
        data: { commissionType: null, commissionValue: null },
      });
      await prisma.partner.update({
        where: { id: partnerAId },
        data: { defaultCommissionType: "PERCENTAGE", defaultCommissionValue: 45 },
      });
      const partnerOverridePreview = buildPreviewSnapshot({
        partner: { commissionType: "PERCENTAGE", commissionValue: 45 },
        performanceLevel: levelObj,
      });
      const partnerOrder = await createOrder(
        orderInput({
          confirmationMethod: "PLATFORM_SERVICE",
          confirmed: undefined,
          previewSnapshot: JSON.stringify(partnerOverridePreview),
        }) as never,
        { partnerId: partnerAId, actorId: partnerAUserId },
      );
      createdOrderIds.push(partnerOrder.id);
      expect(partnerOrder.commissionSource).toBe("PARTNER");

      // 7. GLOBAL fallback
      await prisma.partner.update({
        where: { id: partnerAId },
        data: { defaultCommissionValue: null, performanceLevelId: null },
      });
      const globalPreview = buildPreviewSnapshot({});
      const globalOrder = await createOrder(
        orderInput({
          confirmationMethod: "PLATFORM_SERVICE",
          confirmed: undefined,
          previewSnapshot: JSON.stringify(globalPreview),
        }) as never,
        { partnerId: partnerAId, actorId: partnerAUserId },
      );
      createdOrderIds.push(globalOrder.id);
      expect(globalOrder.commissionSource).toBe("GLOBAL");
    } finally {
      if (createdOrderIds.length > 0) {
        await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
      }
      await prisma.partnerProduct.update({
        where: { partnerId_productId: { partnerId: partnerAId, productId } },
        data: { commissionType: null, commissionValue: null },
      });
      await prisma.partner.update({
        where: { id: partnerAId },
        data: { defaultCommissionValue: null, performanceLevelId: prevLevelId },
      });
      await prisma.performanceLevel.delete({ where: { id: level.id } });
    }
  });
});


