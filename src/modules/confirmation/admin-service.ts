import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { d, roundMoney } from "@/lib/money";
import { recordAudit } from "@/modules/audit/service";
import { ACTIVE_CONFIRMATION_STATUSES } from "./constants";
import { ConfirmationError } from "./service";
import {
  createAgentAdjustmentSchema,
  createAgentPayoutSchema,
  createConfirmationAgentSchema,
  reassignOrderSchema,
  toggleAgentStatusSchema,
} from "./schemas";

export async function listConfirmationAgents() {
  const [agents, ledgerAgg, payoutAgg, activeCounts, confirmedCounts] =
    await Promise.all([
      prisma.user.findMany({
        where: { role: "CONFIRMATION_AGENT" },
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          status: true,
          createdAt: true,
        },
      }),
      prisma.confirmationAgentLedger.groupBy({
        by: ["agentId"],
        _sum: { amount: true },
      }),
      prisma.confirmationAgentPayout.groupBy({
        by: ["agentId"],
        _sum: { amount: true },
      }),
      prisma.order.groupBy({
        by: ["confirmationAgentId"],
        where: {
          confirmationMethod: "PLATFORM_SERVICE",
          confirmationStatus: { in: ["IN_PROGRESS", "CALLBACK_REQUESTED"] },
          confirmationAgentId: { not: null },
        },
        _count: { _all: true },
      }),
      prisma.order.groupBy({
        by: ["confirmationAgentId"],
        where: {
          confirmationMethod: "PLATFORM_SERVICE",
          confirmationStatus: "CONFIRMED",
          confirmationAgentId: { not: null },
        },
        _count: { _all: true },
      }),
    ]);

  const ledgerMap = new Map(
    ledgerAgg.map((r) => [r.agentId, roundMoney(d(r._sum.amount ?? 0))]),
  );
  const payoutMap = new Map(
    payoutAgg.map((r) => [r.agentId, roundMoney(d(r._sum.amount ?? 0))]),
  );
  const activeMap = new Map(
    activeCounts.map((r) => [r.confirmationAgentId!, r._count._all]),
  );
  const confirmedMap = new Map(
    confirmedCounts.map((r) => [r.confirmationAgentId!, r._count._all]),
  );

  return agents.map((a) => {
    const grossPayable = ledgerMap.get(a.id) ?? d(0);
    const totalPaid = payoutMap.get(a.id) ?? d(0);
    const remainingPayable = roundMoney(grossPayable.minus(totalPaid));
    return {
      ...a,
      createdAt: a.createdAt.toISOString(),
      activeOrdersCount: activeMap.get(a.id) ?? 0,
      confirmedOrdersCount: confirmedMap.get(a.id) ?? 0,
      grossPayable: grossPayable.toFixed(3),
      totalPaid: totalPaid.toFixed(3),
      remainingPayable: remainingPayable.toFixed(3),
    };
  });
}

export async function createConfirmationAgent(
  actorId: string,
  rawInput: unknown,
) {
  const input = createConfirmationAgentSchema.parse(rawInput);

  const existing = await prisma.user.findUnique({
    where: { email: input.email },
  });
  if (existing) {
    throw new ConfirmationError("Un compte existe déjà avec cette adresse e-mail.");
  }

  const passwordHash = await bcrypt.hash(input.password, 12);

  return prisma.$transaction(async (tx) => {
    const agent = await tx.user.create({
      data: {
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        passwordHash,
        role: "CONFIRMATION_AGENT",
        status: "ACTIVE",
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        status: true,
      },
    });

    await recordAudit(tx, {
      actorId,
      action: "CONFIRMATION_AGENT_CREATED",
      entityType: "User",
      entityId: agent.id,
      after: {
        email: agent.email,
        firstName: agent.firstName,
        lastName: agent.lastName,
        role: "CONFIRMATION_AGENT",
      },
    });

    return agent;
  });
}

/**
 * Activate or deactivate a Confirmation Agent.
 * When deactivating (DISABLED), all their active (IN_PROGRESS / CALLBACK_REQUESTED)
 * orders are safely unassigned back to PENDING_CONFIRMATION so no order is stranded.
 */
export async function toggleConfirmationAgentStatus(
  actorId: string,
  rawInput: unknown,
) {
  const input = toggleAgentStatusSchema.parse(rawInput);

  return prisma.$transaction(async (tx) => {
    const agent = await tx.user.findUnique({
      where: { id: input.agentId },
      select: { id: true, role: true, status: true, firstName: true, lastName: true },
    });
    if (!agent || agent.role !== "CONFIRMATION_AGENT") {
      throw new ConfirmationError("Confirmatrice introuvable.");
    }

    await tx.user.update({
      where: { id: agent.id },
      data: { status: input.status },
    });

    let releasedCount = 0;
    if (input.status === "DISABLED") {
      const released = await tx.order.updateMany({
        where: {
          confirmationAgentId: agent.id,
          confirmationMethod: "PLATFORM_SERVICE",
          confirmationStatus: { in: ["IN_PROGRESS", "CALLBACK_REQUESTED"] },
        },
        data: {
          confirmationAgentId: null,
          confirmationAssignedAt: null,
          confirmationStatus: "PENDING_CONFIRMATION",
        },
      });
      releasedCount = released.count;
    }

    await recordAudit(tx, {
      actorId,
      action: "CONFIRMATION_AGENT_STATUS_UPDATED",
      entityType: "User",
      entityId: agent.id,
      before: { status: agent.status },
      after: { status: input.status, releasedOrdersCount: releasedCount },
    });

    return { status: input.status, releasedCount };
  });
}

/**
 * Admin assigns or reassigns an active PLATFORM_SERVICE order to an active agent,
 * or unassigns it back to the queue (agentId = "").
 */
export async function reassignConfirmationOrder(
  actorId: string,
  rawInput: unknown,
) {
  const input = reassignOrderSchema.parse(rawInput);
  const targetAgentId = input.agentId?.trim() || null;

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      select: {
        id: true,
        confirmationMethod: true,
        confirmationStatus: true,
        confirmationAgentId: true,
      },
    });
    if (!order) throw new ConfirmationError("Commande introuvable.");
    if (order.confirmationMethod !== "PLATFORM_SERVICE") {
      throw new ConfirmationError("Cette commande ne relève pas du service de confirmation.");
    }
    if (!ACTIVE_CONFIRMATION_STATUSES.includes(order.confirmationStatus)) {
      throw new ConfirmationError("Impossible de réassigner une commande déjà finalisée.");
    }

    if (targetAgentId) {
      const target = await tx.user.findUnique({
        where: { id: targetAgentId },
        select: { id: true, role: true, status: true },
      });
      if (!target || target.role !== "CONFIRMATION_AGENT" || target.status !== "ACTIVE") {
        throw new ConfirmationError("L'agent cible doit être une confirmatrice active.");
      }
    }

    const nextStatus = targetAgentId ? "IN_PROGRESS" : "PENDING_CONFIRMATION";
    await tx.order.update({
      where: { id: order.id },
      data: {
        confirmationAgentId: targetAgentId,
        confirmationAssignedAt: targetAgentId ? new Date() : null,
        confirmationStatus: nextStatus,
      },
    });

    await recordAudit(tx, {
      actorId,
      action: "CONFIRMATION_ORDER_REASSIGNED",
      entityType: "Order",
      entityId: order.id,
      before: {
        confirmationAgentId: order.confirmationAgentId,
        confirmationStatus: order.confirmationStatus,
      },
      after: {
        confirmationAgentId: targetAgentId,
        confirmationStatus: nextStatus,
      },
    });

    return { confirmationAgentId: targetAgentId, confirmationStatus: nextStatus };
  });
}

/**
 * Admin records a controlled payout to a Confirmation Agent.
 * Validated against remaining payable balance from real ledger entries.
 */
export async function recordConfirmationAgentPayout(
  actorId: string,
  rawInput: unknown,
  idempotencyKey?: string,
) {
  const input = createAgentPayoutSchema.parse(rawInput);
  const amount = roundMoney(d(input.amount));

  return prisma.$transaction(async (tx) => {
    const agent = await tx.user.findUnique({
      where: { id: input.agentId },
      select: { id: true, role: true, firstName: true, lastName: true },
    });
    if (!agent || agent.role !== "CONFIRMATION_AGENT") {
      throw new ConfirmationError("Confirmatrice introuvable.");
    }

    const [ledgerSum, payoutSum] = await Promise.all([
      tx.confirmationAgentLedger.aggregate({
        where: { agentId: agent.id },
        _sum: { amount: true },
      }),
      tx.confirmationAgentPayout.aggregate({
        where: { agentId: agent.id },
        _sum: { amount: true },
      }),
    ]);

    const gross = roundMoney(d(ledgerSum._sum.amount ?? 0));
    const paid = roundMoney(d(payoutSum._sum.amount ?? 0));
    const remaining = roundMoney(gross.minus(paid));

    if (amount.greaterThan(remaining)) {
      throw new ConfirmationError(
        `Montant supérieur au solde payable restant (${remaining.toFixed(3)} DT).`,
      );
    }

    const key =
      idempotencyKey ??
      `confirmation-payout:${agent.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

    const existing = await tx.confirmationAgentPayout.findUnique({
      where: { idempotencyKey: key },
    });
    if (existing) return existing;

    const payout = await tx.confirmationAgentPayout.create({
      data: {
        agentId: agent.id,
        amount: new Prisma.Decimal(amount.toFixed(3)),
        paymentMethod: input.paymentMethod,
        reference: input.reference?.trim() || null,
        notes: input.notes?.trim() || null,
        paidById: actorId,
        idempotencyKey: key,
      },
    });

    await recordAudit(tx, {
      actorId,
      action: "CONFIRMATION_AGENT_PAYOUT",
      entityType: "ConfirmationAgentPayout",
      entityId: payout.id,
      after: {
        agentId: agent.id,
        amount: amount.toFixed(3),
        paymentMethod: input.paymentMethod,
        reference: input.reference?.trim() || null,
      },
    });

    return payout;
  });
}

/**
 * Admin records an explicit authorized ledger adjustment for a Confirmation Agent.
 */
export async function recordConfirmationAgentAdjustment(
  actorId: string,
  rawInput: unknown,
  idempotencyKey?: string,
) {
  const input = createAgentAdjustmentSchema.parse(rawInput);
  const amount = roundMoney(d(input.amount));

  return prisma.$transaction(async (tx) => {
    const agent = await tx.user.findUnique({
      where: { id: input.agentId },
      select: { id: true, role: true },
    });
    if (!agent || agent.role !== "CONFIRMATION_AGENT") {
      throw new ConfirmationError("Confirmatrice introuvable.");
    }

    const key =
      idempotencyKey ??
      `confirmation-adj:${agent.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

    const entry = await tx.confirmationAgentLedger.create({
      data: {
        agentId: agent.id,
        type: "ADJUSTMENT",
        amount: new Prisma.Decimal(amount.toFixed(3)),
        description: input.description,
        idempotencyKey: key,
        createdById: actorId,
      },
    });

    await recordAudit(tx, {
      actorId,
      action: "CONFIRMATION_AGENT_ADJUSTMENT",
      entityType: "ConfirmationAgentLedger",
      entityId: entry.id,
      after: {
        agentId: agent.id,
        amount: amount.toFixed(3),
        description: input.description,
      },
    });

    return entry;
  });
}

export async function getConfirmationServiceSummary() {
  const [statusCounts, ledgerTotals, payoutTotals] = await Promise.all([
    prisma.order.groupBy({
      by: ["confirmationStatus"],
      where: { confirmationMethod: "PLATFORM_SERVICE" },
      _count: { _all: true },
    }),
    prisma.confirmationAgentLedger.aggregate({
      _sum: {
        amount: true,
        serviceFee: true,
        platformRevenue: true,
      },
    }),
    prisma.confirmationAgentPayout.aggregate({
      _sum: { amount: true },
    }),
  ]);

  const byStatus = Object.fromEntries(
    statusCounts.map((s) => [s.confirmationStatus, s._count._all]),
  );

  const totalAgentEarnings = roundMoney(d(ledgerTotals._sum.amount ?? 0));
  const totalServiceFees = roundMoney(d(ledgerTotals._sum.serviceFee ?? 0));
  const totalPlatformRevenue = roundMoney(d(ledgerTotals._sum.platformRevenue ?? 0));
  const totalPaidToAgents = roundMoney(d(payoutTotals._sum.amount ?? 0));
  const totalRemainingToAgents = roundMoney(totalAgentEarnings.minus(totalPaidToAgents));

  return {
    byStatus,
    totalServiceFees: totalServiceFees.toFixed(3),
    totalAgentEarnings: totalAgentEarnings.toFixed(3),
    totalPlatformRevenue: totalPlatformRevenue.toFixed(3),
    totalPaidToAgents: totalPaidToAgents.toFixed(3),
    totalRemainingToAgents: totalRemainingToAgents.toFixed(3),
  };
}
