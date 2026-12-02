import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { createOrder } from "@/modules/orders/create";
import { changeOrderStatus } from "@/modules/orders/status";
import {
  claimConfirmationOrder,
  confirmServiceOrder,
  markServiceOrderNegative,
} from "@/modules/confirmation/service";
import {
  getPartnerConfirmationFeeSummary,
  updateConfirmationLiabilityDecision,
} from "@/modules/confirmation/liability-service";
import { createLedgerEntry, settleDueEarnings } from "@/modules/finance/ledger";
import { deriveWalletBalances } from "@/modules/finance/rules";
import { d } from "@/lib/money";
import { getLane, getLaneOrders } from "@/modules/logistics/queries";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";

const prisma = new PrismaClient();
const stamp = Date.now();

let adminId = "";
let agent1Id = "";
let agent2Id = "";
let partnerUserId = "";
let partnerId = "";
let productId = "";
let lowMarginProductId = "";
let counter = 0;

const createdOrderIds: string[] = [];

async function makePlatformServiceOrder(opts: { lowMargin?: boolean } = {}) {
  counter += 1;
  const order = await createOrder(
    {
      productId: opts.lowMargin ? lowMarginProductId : productId,
      quantity: 1,
      sellingPrice: opts.lowMargin ? 32 : 41,
      customerFullName: `Conf Int ${stamp}-${counter}`,
      phone: `55${String(100000 + counter).slice(-6)}`,
      governorate: "Tunis",
      city: "La Marsa",
      address: `${counter} Rue Confirmation`,
      notes: "",
      confirmationMethod: "PLATFORM_SERVICE",
    } as never,
    { partnerId, actorId: partnerUserId },
  );
  createdOrderIds.push(order.id);
  return order;
}

async function makePartnerConfirmedOrder(sellingPrice = 41) {
  counter += 1;
  const order = await createOrder(
    {
      productId,
      quantity: 1,
      sellingPrice,
      customerFullName: `Partner Int ${stamp}-${counter}`,
      phone: `56${String(100000 + counter).slice(-6)}`,
      governorate: "Tunis",
      city: "Ariana",
      address: `${counter} Rue Partner`,
      notes: "",
      confirmationMethod: "PARTNER",
      confirmed: "on",
    } as never,
    { partnerId, actorId: partnerUserId },
  );
  createdOrderIds.push(order.id);
  return order;
}

async function advanceOrderTo(
  orderId: string,
  statuses: readonly (
    | "VALIDATED"
    | "PREPARING"
    | "PACKAGED"
    | "SHIPPED"
    | "IN_DELIVERY"
    | "DELIVERED"
    | "REFUSED"
    | "RETURNED"
    | "CANCELLED"
  )[],
  reason?: string,
) {
  for (const to of statuses) {
    await changeOrderStatus({
      orderId,
      to,
      actorId: adminId,
      role: "SUPER_ADMIN",
      reason,
    });
  }
}

async function getPartnerBalances() {
  const rows = await prisma.financialTransaction.findMany({
    where: { partnerId },
    select: { type: true, status: true, amount: true, idempotencyKey: true },
  });
  return deriveWalletBalances(rows);
}

describe("Confirmation Service — Real PostgreSQL Integration", () => {
  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("TestPass123!", 10);

    const admin = await prisma.user.create({
      data: {
        email: `conf-int-admin-${stamp}@test.local`,
        passwordHash,
        firstName: "Conf",
        lastName: "Admin",
        role: "SUPER_ADMIN",
        status: "ACTIVE",
      },
    });
    adminId = admin.id;

    const a1 = await prisma.user.create({
      data: {
        email: `conf-int-agent1-${stamp}@test.local`,
        passwordHash,
        firstName: "Agent",
        lastName: "One",
        role: "CONFIRMATION_AGENT",
        status: "ACTIVE",
      },
    });
    agent1Id = a1.id;

    const a2 = await prisma.user.create({
      data: {
        email: `conf-int-agent2-${stamp}@test.local`,
        passwordHash,
        firstName: "Agent",
        lastName: "Two",
        role: "CONFIRMATION_AGENT",
        status: "ACTIVE",
      },
    });
    agent2Id = a2.id;

    const pUser = await prisma.user.create({
      data: {
        email: `conf-int-partner-${stamp}@test.local`,
        passwordHash,
        firstName: "Partner",
        lastName: "Conf",
        role: "PARTNER",
        status: "ACTIVE",
      },
    });
    partnerUserId = pUser.id;

    const partner = await prisma.partner.create({
      data: {
        userId: pUser.id,
        displayName: `Partner Conf ${stamp}`,
        code: `CONF${String(stamp).slice(-6)}`,
        status: "ACTIVE",
      },
    });
    partnerId = partner.id;

    // 41 - (20 + 3 + 7) = 11.000 DT contribution
    const prod = await prisma.product.create({
      data: {
        name: `Prod Conf ${stamp}`,
        slug: `prod-conf-${stamp}`,
        sku: `SKU-CONF-${stamp}`,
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

    // 32 - (20 + 3 + 7) = 2.000 DT contribution -> gross < 1.200 DT
    const lowProd = await prisma.product.create({
      data: {
        name: `Prod Low ${stamp}`,
        slug: `prod-low-${stamp}`,
        sku: `SKU-LOW-${stamp}`,
        purchaseCost: 20,
        packagingCost: 3,
        deliveryCost: 7,
        sellingPrice: 32,
        stockQuantity: 200,
        status: "ACTIVE",
        commissionType: "PERCENTAGE",
        commissionValue: 40,
      },
    });
    lowMarginProductId = lowProd.id;

    await prisma.partnerProduct.createMany({
      data: [
        { partnerId, productId: prod.id, status: "ACTIVE" },
        { partnerId, productId: lowProd.id, status: "ACTIVE" },
      ],
    });
  });

  afterAll(async () => {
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
      await prisma.order.deleteMany({
        where: { id: { in: createdOrderIds } },
      });
    }
    if (partnerId) {
      await prisma.financialTransaction.deleteMany({ where: { partnerId } });
      await prisma.partnerProduct.deleteMany({ where: { partnerId } });
      await prisma.wallet.deleteMany({ where: { partnerId } });
      await prisma.customer.deleteMany({ where: { ownerPartnerId: partnerId } });
      await prisma.partner.deleteMany({ where: { id: partnerId } });
    }
    const userIds = [adminId, agent1Id, agent2Id, partnerUserId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    const prodIds = [productId, lowMarginProductId].filter(Boolean);
    if (prodIds.length > 0) {
      await prisma.product.deleteMany({ where: { id: { in: prodIds } } });
    }
    await prisma.$disconnect();
  });

  it("1. partner-confirmed order creates no Confirmation Fee or ConfirmationLiability", async () => {
    const order = await makePartnerConfirmedOrder();
    await advanceOrderTo(order.id, [
      "VALIDATED",
      "PREPARING",
      "PACKAGED",
      "SHIPPED",
      "IN_DELIVERY",
      "DELIVERED",
    ]);

    const fees = await prisma.financialTransaction.findMany({
      where: { orderId: order.id, type: "CONFIRMATION_FEE" },
    });
    const liab = await prisma.confirmationLiability.findUnique({ where: { orderId: order.id } });
    expect(fees).toHaveLength(0);
    expect(liab).toBeNull();
  });

  it("2. agent-confirmed and delivered order charges 1.200 DT, reconciles 1.000 + 0.200, and hands off to Logistics", async () => {
    const order = await makePlatformServiceOrder();
    await claimConfirmationOrder({ orderId: order.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
    await confirmServiceOrder({ orderId: order.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });

    const lane = await getLaneOrders(getLane("TO_VALIDATE"), { q: String(order.orderNumber) });
    expect(lane.items.some((i) => i.id === order.id)).toBe(true);

    const agentLedger = await prisma.confirmationAgentLedger.findMany({
      where: { orderId: order.id },
    });
    expect(agentLedger).toHaveLength(1);
    expect(agentLedger[0].amount.toFixed(3)).toBe("1.000");
    expect(agentLedger[0].platformRevenue.toFixed(3)).toBe("0.200");
    expect(agentLedger[0].serviceFee.toFixed(3)).toBe("1.200");

    await advanceOrderTo(order.id, [
      "VALIDATED",
      "PREPARING",
      "PACKAGED",
      "SHIPPED",
      "IN_DELIVERY",
      "DELIVERED",
    ]);
    await settleDueEarnings({ forceAll: true });

    const liab = await prisma.confirmationLiability.findUnique({ where: { orderId: order.id } });
    expect(liab?.feeStatus).toBe("RECOVERED");
    expect(liab?.recoveredAmount.toFixed(3)).toBe("1.200");
    expect(liab?.remainingAmount.toFixed(3)).toBe("0.000");
  });

  it("3 & 4 & 5 & 6. customer refusal creates 1.200 DT liability without negative availableBalance, then partial & full recovery from future earnings", async () => {
    // Isolate partner wallet baseline by noting current availableBalance
    const baseline = (await getPartnerBalances()).availableBalance;
    if (baseline.greaterThan(0)) {
      await createLedgerEntry(prisma, {
        partnerId,
        type: "WITHDRAWAL",
        amount: baseline.negated(),
        status: "AVAILABLE",
        idempotencyKey: `test-zero-out-${stamp}`,
      });
    }
    expect((await getPartnerBalances()).availableBalance.toFixed(3)).toBe("0.000");

    // Two refused orders after confirmation -> 2 x 1.200 DT = 2.400 DT total due
    const refusedOrder1 = await makePlatformServiceOrder();
    await claimConfirmationOrder(
      { orderId: refusedOrder1.id },
      { id: agent1Id, role: "CONFIRMATION_AGENT" },
    );
    await confirmServiceOrder(
      { orderId: refusedOrder1.id },
      { id: agent1Id, role: "CONFIRMATION_AGENT" },
    );
    await advanceOrderTo(
      refusedOrder1.id,
      ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "REFUSED"],
      "Client a refusé à la livraison",
    );

    const refusedOrder2 = await makePlatformServiceOrder();
    await claimConfirmationOrder(
      { orderId: refusedOrder2.id },
      { id: agent1Id, role: "CONFIRMATION_AGENT" },
    );
    await confirmServiceOrder(
      { orderId: refusedOrder2.id },
      { id: agent1Id, role: "CONFIRMATION_AGENT" },
    );
    await advanceOrderTo(
      refusedOrder2.id,
      ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "REFUSED"],
      "Client a refusé à la livraison",
    );

    const liab1AfterRefusal = await prisma.confirmationLiability.findUnique({
      where: { orderId: refusedOrder1.id },
    });
    expect(liab1AfterRefusal?.decision).toBe("CUSTOMER_REFUSAL");
    expect(liab1AfterRefusal?.feeStatus).toBe("DUE");
    expect(liab1AfterRefusal?.remainingAmount.toFixed(3)).toBe("1.200");
    // availableBalance MUST NOT be negative!
    expect((await getPartnerBalances()).availableBalance.toFixed(3)).toBe("0.000");

    // Future earning: 37.500 DT sellingPrice -> 7.500 contribution (> 7.00 min) -> 30% = 2.250 DT
    // Recovers refusedOrder1 (1.200 full) + refusedOrder2 (1.050 partial, 0.150 remaining)
    const smallOrder = await makePartnerConfirmedOrder(37.5);
    await advanceOrderTo(smallOrder.id, [
      "VALIDATED",
      "PREPARING",
      "PACKAGED",
      "SHIPPED",
      "IN_DELIVERY",
      "DELIVERED",
    ]);
    await settleDueEarnings({ forceAll: true });

    const liab1AfterFirst = await prisma.confirmationLiability.findUnique({
      where: { orderId: refusedOrder1.id },
    });
    const liab2AfterPartial = await prisma.confirmationLiability.findUnique({
      where: { orderId: refusedOrder2.id },
    });
    expect(liab1AfterFirst?.feeStatus).toBe("RECOVERED");
    expect(liab1AfterFirst?.remainingAmount.toFixed(3)).toBe("0.000");
    expect(liab2AfterPartial?.feeStatus).toBe("PARTIALLY_RECOVERED");
    expect(liab2AfterPartial?.recoveredAmount.toFixed(3)).toBe("1.050");
    expect(liab2AfterPartial?.remainingAmount.toFixed(3)).toBe("0.150");
    expect((await getPartnerBalances()).availableBalance.toFixed(3)).toBe("0.000");

    // Repeated settlement must NOT deduct again
    await settleDueEarnings({ forceAll: true });
    const liab2AfterRepeat = await prisma.confirmationLiability.findUnique({
      where: { orderId: refusedOrder2.id },
    });
    expect(liab2AfterRepeat?.recoveredAmount.toFixed(3)).toBe("1.050");

    // Next earning: 41 DT sellingPrice -> 3.300 DT -> recovers remaining 0.150 DT -> leaves 3.150 DT available
    const secondOrder = await makePartnerConfirmedOrder(41);
    await advanceOrderTo(secondOrder.id, [
      "VALIDATED",
      "PREPARING",
      "PACKAGED",
      "SHIPPED",
      "IN_DELIVERY",
      "DELIVERED",
    ]);
    await settleDueEarnings({ forceAll: true });

    const liab2AfterFull = await prisma.confirmationLiability.findUnique({
      where: { orderId: refusedOrder2.id },
    });
    expect(liab2AfterFull?.feeStatus).toBe("RECOVERED");
    expect(liab2AfterFull?.recoveredAmount.toFixed(3)).toBe("1.200");
    expect(liab2AfterFull?.remainingAmount.toFixed(3)).toBe("0.000");
    const expectedAvail = d(smallOrder.partnerEarning)
      .plus(secondOrder.partnerEarning)
      .minus("2.400");
    expect((await getPartnerBalances()).availableBalance.toFixed(3)).toBe(
      expectedAvail.toFixed(3),
    );

    const summary = await getPartnerConfirmationFeeSummary(partnerId);
    expect(summary.outstandingTotal.toFixed(3)).toBe("0.000");
  });

  it("7 & 8. concurrent claims, simultaneous confirmations, and concurrent settlements cannot duplicate entries", async () => {
    const order = await makePlatformServiceOrder();
    const claimResults = await Promise.allSettled([
      claimConfirmationOrder({ orderId: order.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" }),
      claimConfirmationOrder({ orderId: order.id }, { id: agent2Id, role: "CONFIRMATION_AGENT" }),
    ]);
    expect(claimResults.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    const assignedAgent =
      (await prisma.order.findUnique({ where: { id: order.id } }))?.confirmationAgentId ?? agent1Id;

    const confirmResults = await Promise.allSettled([
      confirmServiceOrder({ orderId: order.id }, { id: assignedAgent, role: "CONFIRMATION_AGENT" }),
      confirmServiceOrder({ orderId: order.id }, { id: assignedAgent, role: "CONFIRMATION_AGENT" }),
    ]);
    expect(confirmResults.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    await advanceOrderTo(order.id, [
      "VALIDATED",
      "PREPARING",
      "PACKAGED",
      "SHIPPED",
      "IN_DELIVERY",
      "DELIVERED",
    ]);

    // Concurrent settlements serialized via pg_advisory_xact_lock
    await Promise.all([settleDueEarnings({ forceAll: true }), settleDueEarnings({ forceAll: true })]);
    const ftCount = await prisma.financialTransaction.count({
      where: { orderId: order.id, type: "CONFIRMATION_FEE" },
    });
    expect(ftCount).toBe(1);
  });

  it("9 & 10 & 11 & 12 & 14 & 15. waives fees for AGENT_ERROR, LOGISTICS_FAILURE, PLATFORM_ERROR idempotently, keeps UNDETERMINED pending review, and creates AuditLog", async () => {
    for (const decision of ["AGENT_ERROR", "LOGISTICS_FAILURE", "PLATFORM_ERROR"] as const) {
      const order = await makePlatformServiceOrder();
      await claimConfirmationOrder({ orderId: order.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
      await confirmServiceOrder({ orderId: order.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
      await advanceOrderTo(
        order.id,
        ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "RETURNED"],
        "Colis retourné",
      );

      // Should start as UNDETERMINED / PENDING_REVIEW
      const before = await prisma.confirmationLiability.findUnique({ where: { orderId: order.id } });
      expect(before?.decision).toBe("UNDETERMINED");
      expect(before?.feeStatus).toBe("PENDING_REVIEW");

      // Reason is mandatory
      await expect(
        updateConfirmationLiabilityDecision(adminId, {
          orderId: order.id,
          decision,
          reason: "ab",
        }),
      ).rejects.toThrow();

      await updateConfirmationLiabilityDecision(adminId, {
        orderId: order.id,
        decision,
        reason: `Exonération validée pour ${decision}`,
      });

      // Repeat waiver request must NOT duplicate adjustments
      await updateConfirmationLiabilityDecision(adminId, {
        orderId: order.id,
        decision,
        reason: `Répétition exonération ${decision}`,
      });

      const after = await prisma.confirmationLiability.findUnique({ where: { orderId: order.id } });
      expect(after?.feeStatus).toBe("WAIVED");
      expect(after?.waivedAmount.toFixed(3)).toBe("1.200");
      expect(after?.remainingAmount.toFixed(3)).toBe("0.000");

      const waivers = await prisma.financialTransaction.findMany({
        where: { orderId: order.id, type: "ADJUSTMENT" },
      });
      expect(waivers).toHaveLength(1);
      expect(waivers[0].amount.toFixed(3)).toBe("1.200");

      const audits = await prisma.auditLog.findMany({
        where: { entityType: "ConfirmationLiability", entityId: before!.id },
      });
      expect(audits.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("13. unauthorized roles (CONFIRMATION_AGENT, PARTNER) lack MANAGE_CONFIRMATION_SERVICE permission", async () => {
    const agentCanManage = await hasPermission(
      { id: agent1Id, role: "CONFIRMATION_AGENT" },
      PERMISSIONS.MANAGE_CONFIRMATION_SERVICE,
    );
    const partnerCanManage = await hasPermission(
      { id: partnerUserId, role: "PARTNER" },
      PERMISSIONS.MANAGE_CONFIRMATION_SERVICE,
    );
    expect(agentCanManage).toBe(false);
    expect(partnerCanManage).toBe(false);
  });

  it("17 & 18. failed confirmation and transaction rollback leave zero partial financial records", async () => {
    const order = await makePlatformServiceOrder();
    await prisma.order.update({
      where: { id: order.id },
      data: { grossPartnerEarning: 0.5 },
    });

    await expect(
      confirmServiceOrder({ orderId: order.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" }),
    ).rejects.toThrow();

    expect(await prisma.financialTransaction.count({ where: { orderId: order.id } })).toBe(0);
    expect(await prisma.confirmationAgentLedger.count({ where: { orderId: order.id } })).toBe(0);
    expect(await prisma.confirmationLiability.count({ where: { orderId: order.id } })).toBe(0);

    // Pre-confirmation REFUSED leaves zero fee
    const order2 = await makePlatformServiceOrder();
    await claimConfirmationOrder({ orderId: order2.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
    await markServiceOrderNegative(
      { orderId: order2.id, outcome: "REFUSED", notes: "Client a annulé avant expédition" },
      { id: agent1Id, role: "CONFIRMATION_AGENT" },
    );
    expect(await prisma.financialTransaction.count({ where: { orderId: order2.id } })).toBe(0);
    expect(await prisma.confirmationAgentLedger.count({ where: { orderId: order2.id } })).toBe(0);
  });

  it("19. partial recovery followed by full waiver reconciles totalEarned, availableBalance, pendingBalance, and liability invariant", async () => {
    // Isolate a fresh partner for exact ledger table reconstruction
    const freshUser = await prisma.user.create({
      data: {
        email: `conf-recon-${stamp}@test.local`,
        passwordHash: "hash",
        firstName: "Recon",
        lastName: "Partner",
        role: "PARTNER",
        status: "ACTIVE",
      },
    });
    const freshPartner = await prisma.partner.create({
      data: {
        userId: freshUser.id,
        displayName: `Recon Partner ${stamp}`,
        code: `REC${String(stamp).slice(-6)}`,
        status: "ACTIVE",
      },
    });
    await prisma.partnerProduct.create({
      data: { partnerId: freshPartner.id, productId, status: "ACTIVE" },
    });

    const mkOrder = async (method: "PLATFORM_SERVICE" | "PARTNER", price: number) => {
      counter += 1;
      const o = await createOrder(
        {
          productId,
          quantity: 1,
          sellingPrice: price,
          customerFullName: `Recon ${stamp}-${counter}`,
          phone: `57${String(100000 + counter).slice(-6)}`,
          governorate: "Tunis",
          city: "La Marsa",
          address: `${counter} Rue Recon`,
          notes: "",
          confirmationMethod: method,
          ...(method === "PARTNER" ? { confirmed: "on" } : {}),
        } as never,
        { partnerId: freshPartner.id, actorId: freshUser.id },
      );
      createdOrderIds.push(o.id);
      return o;
    };

    try {
      const o1 = await mkOrder("PLATFORM_SERVICE", 41);
      await claimConfirmationOrder({ orderId: o1.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
      await confirmServiceOrder({ orderId: o1.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
      await advanceOrderTo(o1.id, ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "REFUSED"], "Refus 1");

      const o2 = await mkOrder("PLATFORM_SERVICE", 41);
      await claimConfirmationOrder({ orderId: o2.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
      await confirmServiceOrder({ orderId: o2.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
      await advanceOrderTo(o2.id, ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "REFUSED"], "Refus 2");

      // Check invariant after refusals
      for (const oid of [o1.id, o2.id]) {
        const l = await prisma.confirmationLiability.findUniqueOrThrow({ where: { orderId: oid } });
        expect(d(l.recoveredAmount).plus(l.waivedAmount).plus(l.remainingAmount).toFixed(3)).toBe(
          l.originalFee.toFixed(3),
        );
      }

      // 37.5 -> 7.50 * 30% = 2.250 DT earning -> recovers o1 (1.200) + o2 partial (1.050, 0.150 remaining)
      const o3 = await mkOrder("PARTNER", 37.5);
      await advanceOrderTo(o3.id, ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "DELIVERED"]);
      await settleDueEarnings({ forceAll: true });

      const rowsPartial = await prisma.financialTransaction.findMany({
        where: { partnerId: freshPartner.id },
        orderBy: { createdAt: "asc" },
      });
      const balPartial = deriveWalletBalances(rowsPartial);
      expect(balPartial.availableBalance.toFixed(3)).toBe("0.000");
      expect(balPartial.pendingBalance.toFixed(3)).toBe("-0.150");
      expect(balPartial.totalEarned.toFixed(3)).toBe("-0.150"); // 2.250 - 2.400 = -0.150

      // Waive o2 (1.050 already recovered -> refunded AVAILABLE; 0.150 remaining -> cancelled PENDING)
      await updateConfirmationLiabilityDecision(adminId, {
        orderId: o2.id,
        decision: "LOGISTICS_FAILURE",
        reason: "Défaillance transporteur prouvée",
      });

      const l2 = await prisma.confirmationLiability.findUniqueOrThrow({ where: { orderId: o2.id } });
      expect(d(l2.recoveredAmount).plus(l2.waivedAmount).plus(l2.remainingAmount).toFixed(3)).toBe(
        l2.originalFee.toFixed(3),
      );

      const rowsFinal = await prisma.financialTransaction.findMany({
        where: { partnerId: freshPartner.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const balFinal = deriveWalletBalances(rowsFinal);
      const ledgerSum = rowsFinal.reduce((acc, r) => acc.plus(d(r.amount)), d(0));

      expect(balFinal.availableBalance.toFixed(3)).toBe("1.050");
      expect(balFinal.pendingBalance.toFixed(3)).toBe("0.000");
      expect(balFinal.totalEarned.toFixed(3)).toBe("1.050");
      expect(ledgerSum.toFixed(3)).toBe("1.050");

      console.log(
        "[RECON TABLE 19]",
        JSON.stringify(
          rowsFinal.map((r) => ({
            id: r.id,
            type: r.type,
            amount: r.amount.toFixed(3),
            status: r.status,
            availableAt: r.availableAt?.toISOString() ?? null,
            idempotencyKey: r.idempotencyKey,
          })),
        ),
      );
    } finally {
      await prisma.confirmationLiabilityRecovery.deleteMany({
        where: { liability: { partnerId: freshPartner.id } },
      });
      await prisma.confirmationLiability.deleteMany({ where: { partnerId: freshPartner.id } });
      await prisma.financialTransaction.deleteMany({ where: { partnerId: freshPartner.id } });
      await prisma.confirmationAgentLedger.deleteMany({ where: { partnerId: freshPartner.id } });
      await prisma.orderStatusHistory.deleteMany({ where: { order: { partnerId: freshPartner.id } } });
      await prisma.orderItem.deleteMany({ where: { order: { partnerId: freshPartner.id } } });
      await prisma.order.deleteMany({ where: { partnerId: freshPartner.id } });
      await prisma.partnerProduct.deleteMany({ where: { partnerId: freshPartner.id } });
      await prisma.wallet.deleteMany({ where: { partnerId: freshPartner.id } });
      await prisma.customer.deleteMany({ where: { ownerPartnerId: freshPartner.id } });
      await prisma.partner.deleteMany({ where: { id: freshPartner.id } });
      await prisma.user.deleteMany({ where: { id: freshUser.id } });
    }
  });

  it("20 & 21. concurrent Admin waivers and waiver racing with settlement are serialized without 25P02 or double refunds", async () => {
    const oA = await makePlatformServiceOrder();
    await claimConfirmationOrder({ orderId: oA.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
    await confirmServiceOrder({ orderId: oA.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
    await advanceOrderTo(oA.id, ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "DELIVERED"]);
    await settleDueEarnings({ forceAll: true });

    // Two simultaneous Admin waiver requests on the same liability -> BOTH must succeed idempotently (zero 25P02)
    const [w1, w2] = await Promise.allSettled([
      updateConfirmationLiabilityDecision(adminId, {
        orderId: oA.id,
        decision: "AGENT_ERROR",
        reason: "Erreur agent concurrente #1",
      }),
      updateConfirmationLiabilityDecision(adminId, {
        orderId: oA.id,
        decision: "AGENT_ERROR",
        reason: "Erreur agent concurrente #2",
      }),
    ]);
    expect(w1.status).toBe("fulfilled");
    expect(w2.status).toBe("fulfilled");

    // Repeated waiver + repeated settlement -> zero duplicates
    const w3 = await updateConfirmationLiabilityDecision(adminId, {
      orderId: oA.id,
      decision: "AGENT_ERROR",
      reason: "Répétition après exonération",
    });
    expect(w3.feeStatus).toBe("WAIVED");
    await settleDueEarnings({ forceAll: true });

    const adjRowsA = await prisma.financialTransaction.findMany({
      where: { orderId: oA.id, type: "ADJUSTMENT" },
    });
    expect(adjRowsA).toHaveLength(1);
    expect(adjRowsA[0].amount.toFixed(3)).toBe("1.200");

    // Waiver racing with liability recovery on a refused order + settling earning
    const oB = await makePlatformServiceOrder();
    await claimConfirmationOrder({ orderId: oB.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
    await confirmServiceOrder({ orderId: oB.id }, { id: agent1Id, role: "CONFIRMATION_AGENT" });
    await advanceOrderTo(oB.id, ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "REFUSED"], "Refus race");

    const oC = await makePartnerConfirmedOrder(41);
    await advanceOrderTo(oC.id, ["VALIDATED", "PREPARING", "PACKAGED", "SHIPPED", "IN_DELIVERY", "DELIVERED"]);

    const [raceWaive, raceSettle] = await Promise.allSettled([
      updateConfirmationLiabilityDecision(adminId, {
        orderId: oB.id,
        decision: "PLATFORM_ERROR",
        reason: "Erreur système pendant settlement",
      }),
      settleDueEarnings({ forceAll: true }),
    ]);
    expect(raceWaive.status).toBe("fulfilled");
    expect(raceSettle.status).toBe("fulfilled");

    const lB = await prisma.confirmationLiability.findUniqueOrThrow({ where: { orderId: oB.id } });
    expect(lB.feeStatus).toBe("WAIVED");
    expect(d(lB.recoveredAmount).plus(lB.waivedAmount).plus(lB.remainingAmount).toFixed(3)).toBe(
      lB.originalFee.toFixed(3),
    );
  });
});
