import {
  Prisma,
  type CallAttemptOutcome,
  type ConfirmationStatus,
  type Role,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { d, roundMoney } from "@/lib/money";
import { isAdminRole } from "@/lib/roles";
import { recordAudit } from "@/modules/audit/service";
import { createLedgerEntry, recomputeWallet } from "@/modules/finance/ledger";
import {
  notifyBackOffice,
  notifyPartnerAccount,
} from "@/modules/notifications/service";
import { dispatchPartnerPushEvent } from "@/modules/push/service";
import {
  ACTIVE_CONFIRMATION_STATUSES,
  computeConfirmationServiceSplit,
} from "./constants";
import {
  confirmServiceOrderSchema,
  negativeOutcomeSchema,
  orderIdSchema,
  recordCallAttemptSchema,
} from "./schemas";

export class ConfirmationError extends Error {}

export type ConfirmationActor = {
  id: string;
  role: Role;
};

async function assertActiveAgentOrAdmin(
  tx: Prisma.TransactionClient,
  actor: ConfirmationActor,
) {
  if (isAdminRole(actor.role)) {
    const user = await tx.user.findUnique({
      where: { id: actor.id },
      select: { id: true, status: true, role: true },
    });
    if (!user || user.status !== "ACTIVE") {
      throw new ConfirmationError("Compte administrateur inactif.");
    }
    return user;
  }
  if (actor.role === "CONFIRMATION_AGENT") {
    const user = await tx.user.findUnique({
      where: { id: actor.id },
      select: { id: true, status: true, role: true },
    });
    if (!user || user.role !== "CONFIRMATION_AGENT" || user.status !== "ACTIVE") {
      throw new ConfirmationError("Votre compte confirmatrice est inactif ou désactivé.");
    }
    return user;
  }
  throw new ConfirmationError("Action réservée au service de confirmation.");
}

/**
 * Atomically claim an available PLATFORM_SERVICE order.
 * Uses a conditional UPDATE (confirmationAgentId IS NULL) so two agents
 * racing for the same order can NEVER both claim it.
 */
export async function claimConfirmationOrder(
  rawInput: unknown,
  actor: ConfirmationActor,
) {
  const { orderId } = orderIdSchema.parse(rawInput);

  return prisma.$transaction(async (tx) => {
    await assertActiveAgentOrAdmin(tx, actor);

    const existing = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNumber: true,
        partnerId: true,
        confirmationMethod: true,
        confirmationStatus: true,
        confirmationAgentId: true,
      },
    });

    if (!existing) {
      throw new ConfirmationError("Commande introuvable.");
    }
    if (existing.confirmationMethod !== "PLATFORM_SERVICE") {
      throw new ConfirmationError("Cette commande relève de la confirmation partenaire.");
    }
    if (
      existing.confirmationStatus !== "PENDING_CONFIRMATION" &&
      existing.confirmationStatus !== "CALLBACK_REQUESTED"
    ) {
      throw new ConfirmationError("Cette commande n'est plus en attente de prise en charge.");
    }

    const now = new Date();
    const claimed = await tx.order.updateMany({
      where: {
        id: orderId,
        confirmationMethod: "PLATFORM_SERVICE",
        confirmationStatus: { in: ["PENDING_CONFIRMATION", "CALLBACK_REQUESTED"] },
        confirmationAgentId: null,
      },
      data: {
        confirmationAgentId: actor.id,
        confirmationAssignedAt: now,
        confirmationStatus: "IN_PROGRESS",
      },
    });

    if (claimed.count === 0) {
      throw new ConfirmationError(
        "Cette commande vient d'être prise en charge par une autre confirmatrice.",
      );
    }

    await recordAudit(tx, {
      actorId: actor.id,
      action: "CONFIRMATION_ORDER_CLAIMED",
      entityType: "Order",
      entityId: orderId,
      before: {
        confirmationStatus: existing.confirmationStatus,
        confirmationAgentId: existing.confirmationAgentId,
      },
      after: {
        confirmationStatus: "IN_PROGRESS",
        confirmationAgentId: actor.id,
      },
    });

    await notifyPartnerAccount(tx, existing.partnerId, {
      type: "CONFIRMATION",
      title: `Confirmation en cours — commande #${existing.orderNumber}`,
      body: "Notre service de confirmation a pris en charge votre commande et contacte le client.",
      link: `/mes-commandes/${orderId}`,
    });

    return tx.order.findUniqueOrThrow({ where: { id: orderId } });
  });
}

/**
 * Start/resume processing an order already assigned to the agent (e.g. CALLBACK_REQUESTED -> IN_PROGRESS).
 */
export async function startProcessingOrder(
  rawInput: unknown,
  actor: ConfirmationActor,
) {
  const { orderId } = orderIdSchema.parse(rawInput);

  return prisma.$transaction(async (tx) => {
    await assertActiveAgentOrAdmin(tx, actor);

    const existing = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        confirmationMethod: true,
        confirmationStatus: true,
        confirmationAgentId: true,
      },
    });

    if (!existing) throw new ConfirmationError("Commande introuvable.");
    if (existing.confirmationMethod !== "PLATFORM_SERVICE") {
      throw new ConfirmationError("Commande hors service de confirmation.");
    }
    if (!ACTIVE_CONFIRMATION_STATUSES.includes(existing.confirmationStatus)) {
      throw new ConfirmationError("Cette commande est déjà finalisée.");
    }
    if (
      !isAdminRole(actor.role) &&
      existing.confirmationAgentId &&
      existing.confirmationAgentId !== actor.id
    ) {
      throw new ConfirmationError("Cette commande est assignée à une autre confirmatrice.");
    }

    const updated = await tx.order.updateMany({
      where: {
        id: orderId,
        confirmationStatus: { in: ACTIVE_CONFIRMATION_STATUSES },
      },
      data: {
        confirmationStatus: "IN_PROGRESS",
        confirmationAgentId: existing.confirmationAgentId ?? actor.id,
        confirmationAssignedAt: existing.confirmationAgentId ? undefined : new Date(),
      },
    });
    if (updated.count === 0) {
      throw new ConfirmationError("Impossible de démarrer le traitement.");
    }

    return tx.order.findUniqueOrThrow({ where: { id: orderId } });
  });
}

/**
 * Record a call attempt (NO_ANSWER, BUSY, WRONG_NUMBER, CALLBACK_REQUESTED).
 * Supports scheduling a callback and notifying the partner when callback is requested.
 */
export async function recordCallAttempt(
  rawInput: unknown,
  actor: ConfirmationActor,
) {
  const input = recordCallAttemptSchema.parse(rawInput);
  const trimmedNotes = input.notes?.trim() || null;

  return prisma.$transaction(async (tx) => {
    await assertActiveAgentOrAdmin(tx, actor);

    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      select: {
        id: true,
        orderNumber: true,
        partnerId: true,
        confirmationMethod: true,
        confirmationStatus: true,
        confirmationAgentId: true,
      },
    });

    if (!order) throw new ConfirmationError("Commande introuvable.");
    if (order.confirmationMethod !== "PLATFORM_SERVICE") {
      throw new ConfirmationError("Commande hors service de confirmation.");
    }
    if (!ACTIVE_CONFIRMATION_STATUSES.includes(order.confirmationStatus)) {
      throw new ConfirmationError("Cette commande est déjà finalisée.");
    }
    if (
      !isAdminRole(actor.role) &&
      order.confirmationAgentId &&
      order.confirmationAgentId !== actor.id
    ) {
      throw new ConfirmationError("Cette commande est assignée à une autre confirmatrice.");
    }

    let callbackAt: Date | null = null;
    if (input.callbackAt && input.callbackAt.trim()) {
      const parsed = new Date(input.callbackAt);
      if (!Number.isNaN(parsed.getTime())) {
        callbackAt = parsed;
      }
    }

    const attempt = await tx.confirmationCallAttempt.create({
      data: {
        orderId: order.id,
        agentId: actor.id,
        outcome: input.outcome as CallAttemptOutcome,
        notes: trimmedNotes,
        callbackAt,
      },
    });

    const nextStatus: ConfirmationStatus =
      input.outcome === "CALLBACK_REQUESTED"
        ? "CALLBACK_REQUESTED"
        : order.confirmationStatus === "PENDING_CONFIRMATION"
          ? "IN_PROGRESS"
          : order.confirmationStatus;

    await tx.order.update({
      where: { id: order.id },
      data: {
        confirmationStatus: nextStatus,
        confirmationAgentId: order.confirmationAgentId ?? actor.id,
        confirmationAssignedAt: order.confirmationAgentId ? undefined : new Date(),
        callbackScheduledAt:
          input.outcome === "CALLBACK_REQUESTED" ? callbackAt : undefined,
        confirmationNotes: trimmedNotes ?? undefined,
      },
    });

    await recordAudit(tx, {
      actorId: actor.id,
      action: "CONFIRMATION_CALL_RECORDED",
      entityType: "Order",
      entityId: order.id,
      after: {
        outcome: input.outcome,
        callbackAt: callbackAt?.toISOString() ?? null,
        notes: trimmedNotes,
      },
    });

    if (input.outcome === "CALLBACK_REQUESTED") {
      await notifyPartnerAccount(tx, order.partnerId, {
        type: "CONFIRMATION",
        title: `Rappel demandé — commande #${order.orderNumber}`,
        body: callbackAt
          ? `Le client a demandé un rappel le ${callbackAt.toLocaleString("fr-FR")}.`
          : "Le client a demandé à être rappelé par notre service de confirmation.",
        link: `/mes-commandes/${order.id}`,
      });
    }

    return attempt;
  });
}

/**
 * Confirm a PLATFORM_SERVICE order:
 * - Idempotent & concurrency-safe (Serializable + conditional updateMany + unique ledger idempotencyKeys).
 * - Deducts 1.200 DT from partner gross commission (net = gross - 1.200).
 * - Credits 1.000 DT to Confirmation Agent ledger.
 * - Records 0.200 DT additional platform revenue.
 * - Moves Order.status from PENDING_CONFIRMATION -> CONFIRMED (enters Logistics automatically).
 */
export async function confirmServiceOrder(
  rawInput: unknown,
  actor: ConfirmationActor,
) {
  const input = confirmServiceOrderSchema.parse(rawInput);
  const trimmedNotes = input.notes?.trim() || null;

  const confirmed = await prisma.$transaction(
    async (tx) => {
      await assertActiveAgentOrAdmin(tx, actor);

      const order = await tx.order.findUnique({
        where: { id: input.orderId },
        select: {
          id: true,
          orderNumber: true,
          partnerId: true,
          status: true,
          confirmationMethod: true,
          confirmationStatus: true,
          confirmationAgentId: true,
          confirmationFee: true,
          confirmationAgentEarning: true,
          confirmationPlatformRevenue: true,
          grossPartnerEarning: true,
          partnerEarning: true,
          platformShare: true,
          contribution: true,
          initialSnapshot: true,
          finalSnapshot: true,
        },
      });

      if (!order) throw new ConfirmationError("Commande introuvable.");
      if (order.confirmationMethod !== "PLATFORM_SERVICE") {
        throw new ConfirmationError("Cette commande ne relève pas du service de confirmation.");
      }
      if (order.confirmationStatus === "CONFIRMED") {
        throw new ConfirmationError("Cette commande est déjà confirmée.");
      }
      if (
        !ACTIVE_CONFIRMATION_STATUSES.includes(order.confirmationStatus) ||
        order.status !== "PENDING_CONFIRMATION"
      ) {
        throw new ConfirmationError("Cette commande ne peut plus être confirmée.");
      }
      if (
        !isAdminRole(actor.role) &&
        order.confirmationAgentId &&
        order.confirmationAgentId !== actor.id
      ) {
        throw new ConfirmationError("Cette commande est assignée à une autre confirmatrice.");
      }

      // Use the immutable pricing snapshot captured at order creation time.
      // Never read current Admin settings for an already-created order.
      // Reject legacy/missing snapshots (e.g. 0.000 / 0.000 / 0.000) safely for Admin review.
      const snapshotServiceFee = roundMoney(d(order.confirmationFee));
      const snapshotAgentEarning = roundMoney(d(order.confirmationAgentEarning));
      const snapshotPlatformRevenue = roundMoney(d(order.confirmationPlatformRevenue));

      if (
        !snapshotServiceFee.greaterThan(0) ||
        snapshotAgentEarning.lessThan(0) ||
        snapshotPlatformRevenue.lessThan(0) ||
        !snapshotServiceFee.equals(
          roundMoney(snapshotAgentEarning.plus(snapshotPlatformRevenue)),
        )
      ) {
        throw new ConfirmationError(
          "Snapshot tarifaire manquant ou invalide sur cette commande. Revue administrateur requise avant confirmation.",
        );
      }

      const grossCommission = order.grossPartnerEarning ?? order.partnerEarning;
      const split = computeConfirmationServiceSplit(grossCommission, order.platformShare, {
        serviceFee: snapshotServiceFee,
        agentEarning: snapshotAgentEarning,
        platformRevenue: snapshotPlatformRevenue,
      });
      if (!split.eligible) {
        throw new ConfirmationError(split.reason);
      }

      const now = new Date();
      const earningAgentId = order.confirmationAgentId ?? actor.id;

      // Optimistic lock: only transition once.
      const lock = await tx.order.updateMany({
        where: {
          id: order.id,
          status: "PENDING_CONFIRMATION",
          confirmationMethod: "PLATFORM_SERVICE",
          confirmationStatus: { in: ACTIVE_CONFIRMATION_STATUSES },
        },
        data: {
          status: "CONFIRMED",
          confirmationStatus: "CONFIRMED",
          confirmationAgentId: earningAgentId,
          confirmationAssignedAt: order.confirmationAgentId ? undefined : now,
          confirmedByUserId: actor.id,
          confirmationCompletedAt: now,
          confirmationFee: new Prisma.Decimal(snapshotServiceFee.toFixed(3)),
          confirmationAgentEarning: new Prisma.Decimal(snapshotAgentEarning.toFixed(3)),
          confirmationPlatformRevenue: new Prisma.Decimal(
            snapshotPlatformRevenue.toFixed(3),
          ),
          grossPartnerEarning: new Prisma.Decimal(split.grossPartnerEarning.toFixed(3)),
          netPartnerEarning: new Prisma.Decimal(split.netPartnerEarning.toFixed(3)),
          partnerEarning: new Prisma.Decimal(split.netPartnerEarning.toFixed(2)),
          platformShare: new Prisma.Decimal(split.platformTotalShare.toFixed(2)),
          partnerConfirmedAt: now,
          finalSnapshot:
            order.finalSnapshot ??
            (order.initialSnapshot as Prisma.InputJsonValue | undefined),
          confirmationNotes: trimmedNotes ?? undefined,
        },
      });

      if (lock.count === 0) {
        throw new ConfirmationError(
          "La commande a déjà été confirmée ou modifiée simultanément.",
        );
      }

      await tx.confirmationCallAttempt.create({
        data: {
          orderId: order.id,
          agentId: actor.id,
          outcome: "CONFIRMED",
          notes: trimmedNotes ?? "Commande confirmée avec le client.",
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          oldStatus: "PENDING_CONFIRMATION",
          newStatus: "CONFIRMED",
          changedById: actor.id,
          reason: "Confirmée par le service de confirmation Ecom Partner",
        },
      });

      // 1. Partner debit from order snapshot (PENDING until order delivery/settlement so availableBalance never goes negative mid-flight)
      await createLedgerEntry(tx, {
        partnerId: order.partnerId,
        orderId: order.id,
        type: "CONFIRMATION_FEE",
        amount: snapshotServiceFee.negated(),
        status: "PENDING",
        availableAt: null,
        idempotencyKey: `confirmation-fee:order:${order.id}`,
        description: `Frais service confirmation — commande #${order.orderNumber}`,
        createdById: actor.id,
      });
      await recomputeWallet(tx, order.partnerId);

      // 2. Confirmation Agent payable credit + Platform revenue from order snapshot
      const agentLedgerKey = `confirmation-earning:order:${order.id}`;
      const existingAgentEntry = await tx.confirmationAgentLedger.findUnique({
        where: { idempotencyKey: agentLedgerKey },
      });
      if (!existingAgentEntry) {
        try {
          await tx.confirmationAgentLedger.create({
            data: {
              agentId: earningAgentId,
              orderId: order.id,
              partnerId: order.partnerId,
              type: "CONFIRMATION_EARNING",
              amount: new Prisma.Decimal(snapshotAgentEarning.toFixed(3)),
              serviceFee: new Prisma.Decimal(snapshotServiceFee.toFixed(3)),
              platformRevenue: new Prisma.Decimal(
                snapshotPlatformRevenue.toFixed(3),
              ),
              description: `Confirmation commande #${order.orderNumber}`,
              idempotencyKey: agentLedgerKey,
              createdById: actor.id,
            },
          });
        } catch (err) {
          if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) {
            throw err;
          }
        }
      }

      // 3. Create ConfirmationLiability record from order snapshot (PENDING until delivery/outcome)
      const existingLiability = await tx.confirmationLiability.findUnique({
        where: { orderId: order.id },
      });
      if (!existingLiability) {
        try {
          await tx.confirmationLiability.create({
            data: {
              orderId: order.id,
              partnerId: order.partnerId,
              agentId: earningAgentId,
              decision: "UNDETERMINED",
              feeStatus: "PENDING",
              originalFee: new Prisma.Decimal(snapshotServiceFee.toFixed(3)),
              recoveredAmount: new Prisma.Decimal("0.000"),
              waivedAmount: new Prisma.Decimal("0.000"),
              remainingAmount: new Prisma.Decimal(snapshotServiceFee.toFixed(3)),
            },
          });
        } catch (err) {
          if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) {
            throw err;
          }
        }
      }

      await recordAudit(tx, {
        actorId: actor.id,
        action: "CONFIRMATION_SERVICE_CONFIRMED",
        entityType: "Order",
        entityId: order.id,
        before: { status: "PENDING_CONFIRMATION", confirmationStatus: order.confirmationStatus },
        after: {
          status: "CONFIRMED",
          confirmationStatus: "CONFIRMED",
          agentId: earningAgentId,
          grossPartnerEarning: split.grossPartnerEarning.toFixed(3),
          confirmationFee: snapshotServiceFee.toFixed(3),
          netPartnerEarning: split.netPartnerEarning.toFixed(3),
          agentEarning: snapshotAgentEarning.toFixed(3),
          platformRevenue: snapshotPlatformRevenue.toFixed(3),
        },
      });

      // Partner notification
      await notifyPartnerAccount(tx, order.partnerId, {
        type: "CONFIRMATION",
        title: `Commande #${order.orderNumber} confirmée`,
        body: `Votre commande #${order.orderNumber} a été confirmée par notre service (${snapshotServiceFee.toFixed(3)} DT déduits) et transmise à la logistique.`,
        link: `/mes-commandes/${order.id}`,
      });

      // Logistics / Operations notification
      await notifyBackOffice(tx, {
        type: "CONFIRMATION",
        title: `Commande #${order.orderNumber} prête pour la logistique`,
        body: `Le service de confirmation a validé la commande #${order.orderNumber}. Elle est prête dans la file « À valider ».`,
        link: `/logistique`,
      });

      return tx.order.findUniqueOrThrow({ where: { id: order.id } });
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5000,
      timeout: 10000,
    },
  );

  await dispatchPartnerPushEvent(confirmed.partnerId, {
    eventType: "ORDER_CONFIRMED",
    title: `✅ Commande #${confirmed.orderNumber} confirmée`,
    body: "Votre commande a été confirmée par notre service et envoyée en logistique.",
    link: `/mes-commandes/${confirmed.id}`,
    relatedEntityType: "Order",
    relatedEntityId: confirmed.id,
    idempotencyKey: `confirmation-confirmed:${confirmed.id}`,
  });

  return confirmed;
}

/**
 * Mark a PLATFORM_SERVICE order as REFUSED or UNREACHABLE.
 * - Does NOT enter Logistics (Order.status -> CANCELLED, stock restocked).
 * - Preserves Order.confirmationStatus = REFUSED or UNREACHABLE.
 * - Charges ZERO fee to partner, ZERO agent earning, ZERO platform service revenue.
 */
export async function markServiceOrderNegative(
  rawInput: unknown,
  actor: ConfirmationActor,
) {
  const input = negativeOutcomeSchema.parse(rawInput);
  const reason = input.notes.trim();

  const updated = await prisma.$transaction(async (tx) => {
    await assertActiveAgentOrAdmin(tx, actor);

    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { items: true },
    });

    if (!order) throw new ConfirmationError("Commande introuvable.");
    if (order.confirmationMethod !== "PLATFORM_SERVICE") {
      throw new ConfirmationError("Commande hors service de confirmation.");
    }
    if (
      !ACTIVE_CONFIRMATION_STATUSES.includes(order.confirmationStatus) ||
      order.status !== "PENDING_CONFIRMATION"
    ) {
      throw new ConfirmationError("Cette commande est déjà finalisée.");
    }
    if (
      !isAdminRole(actor.role) &&
      order.confirmationAgentId &&
      order.confirmationAgentId !== actor.id
    ) {
      throw new ConfirmationError("Cette commande est assignée à une autre confirmatrice.");
    }

    const now = new Date();
    const lock = await tx.order.updateMany({
      where: {
        id: order.id,
        status: "PENDING_CONFIRMATION",
        confirmationMethod: "PLATFORM_SERVICE",
        confirmationStatus: { in: ACTIVE_CONFIRMATION_STATUSES },
      },
      data: {
        status: "CANCELLED",
        confirmationStatus: input.outcome,
        confirmationAgentId: order.confirmationAgentId ?? actor.id,
        confirmationAssignedAt: order.confirmationAgentId ? undefined : now,
        confirmedByUserId: actor.id,
        confirmationCompletedAt: now,
        confirmationNotes: reason,
        confirmationFee: new Prisma.Decimal("0.000"),
        confirmationAgentEarning: new Prisma.Decimal("0.000"),
        confirmationPlatformRevenue: new Prisma.Decimal("0.000"),
      },
    });

    if (lock.count === 0) {
      throw new ConfirmationError("La commande a déjà été modifiée.");
    }

    // Restock items since the order never entered Logistics
    for (const item of order.items) {
      await tx.product.update({
        where: { id: item.productId },
        data: { stockQuantity: { increment: item.quantity } },
      });
    }

    await tx.confirmationCallAttempt.create({
      data: {
        orderId: order.id,
        agentId: actor.id,
        outcome: input.outcome,
        notes: reason,
      },
    });

    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        oldStatus: "PENDING_CONFIRMATION",
        newStatus: "CANCELLED",
        changedById: actor.id,
        reason: `${input.outcome === "REFUSED" ? "Refusée" : "Injoignable"} (service confirmation) : ${reason}`,
      },
    });

    await recordAudit(tx, {
      actorId: actor.id,
      action:
        input.outcome === "REFUSED"
          ? "CONFIRMATION_SERVICE_REFUSED"
          : "CONFIRMATION_SERVICE_UNREACHABLE",
      entityType: "Order",
      entityId: order.id,
      before: { status: "PENDING_CONFIRMATION", confirmationStatus: order.confirmationStatus },
      after: { status: "CANCELLED", confirmationStatus: input.outcome, reason },
    });

    const outcomeLabel =
      input.outcome === "REFUSED" ? "refusée par le client" : "client injoignable";

    await notifyPartnerAccount(tx, order.partnerId, {
      type: "CONFIRMATION",
      title: `Commande #${order.orderNumber} — ${input.outcome === "REFUSED" ? "Refusée" : "Injoignable"}`,
      body: `Service de confirmation : ${outcomeLabel}. Aucun frais de confirmation n'a été facturé. Motif : ${reason}.`,
      link: `/mes-commandes/${order.id}`,
    });

    return tx.order.findUniqueOrThrow({ where: { id: order.id } });
  });

  await dispatchPartnerPushEvent(updated.partnerId, {
    eventType: "ORDER_CANCELLED",
    title: `❌ Commande #${updated.orderNumber} non confirmée`,
    body: `Statut confirmation : ${input.outcome === "REFUSED" ? "Refusée" : "Injoignable"}. Aucun frais facturé.`,
    link: `/mes-commandes/${updated.id}`,
    relatedEntityType: "Order",
    relatedEntityId: updated.id,
    idempotencyKey: `confirmation-negative:${updated.id}:${input.outcome}`,
  });

  return updated;
}

/**
 * Notify all active CONFIRMATION_AGENT users when a new PLATFORM_SERVICE order enters the queue.
 */
export async function notifyConfirmationAgentsNewOrder(
  tx: Prisma.TransactionClient,
  order: { id: string; orderNumber: number },
) {
  const agents = await tx.user.findMany({
    where: { role: "CONFIRMATION_AGENT", status: "ACTIVE" },
    select: { id: true },
  });
  if (agents.length === 0) return;

  await tx.notification.createMany({
    data: agents.map((a) => ({
      userId: a.id,
      type: "CONFIRMATION",
      title: `Nouvelle commande à confirmer #${order.orderNumber}`,
      body: `La commande #${order.orderNumber} est disponible dans la file de confirmation.`,
      link: `/confirmation`,
      relatedEntityType: "Order",
      relatedEntityId: order.id,
    })),
  });
}

/**
 * Query orders for Confirmation Dashboard (CONFIRMATION_AGENT or Admin).
 */
export async function listConfirmationOrders(opts: {
  section?: ConfirmationStatus | "ALL";
  q?: string;
  agentId?: string;
  onlyMineOrUnassignedForAgentId?: string;
}) {
  const and: Prisma.OrderWhereInput[] = [
    { confirmationMethod: "PLATFORM_SERVICE" },
  ];

  if (opts.section && opts.section !== "ALL") {
    and.push({ confirmationStatus: opts.section });
  }

  if (opts.onlyMineOrUnassignedForAgentId) {
    // Agents see all unassigned PENDING_CONFIRMATION orders + orders assigned to them.
    and.push({
      OR: [
        { confirmationAgentId: opts.onlyMineOrUnassignedForAgentId },
        {
          confirmationAgentId: null,
          confirmationStatus: { in: ["PENDING_CONFIRMATION", "CALLBACK_REQUESTED"] },
        },
      ],
    });
  } else if (opts.agentId) {
    and.push({ confirmationAgentId: opts.agentId });
  }

  if (opts.q && opts.q.trim()) {
    const q = opts.q.trim();
    if (/^\d+$/.test(q)) {
      and.push({
        OR: [
          { orderNumber: Number(q) },
          { customer: { phone: { contains: q } } },
        ],
      });
    } else {
      and.push({
        OR: [
          { customer: { fullName: { contains: q, mode: "insensitive" } } },
          { customer: { city: { contains: q, mode: "insensitive" } } },
          { customer: { governorate: { contains: q, mode: "insensitive" } } },
          { partner: { displayName: { contains: q, mode: "insensitive" } } },
          { partner: { code: { contains: q, mode: "insensitive" } } },
        ],
      });
    }
  }

  return prisma.order.findMany({
    where: { AND: and },
    orderBy: [{ createdAt: "desc" }],
    take: 150,
    select: {
      id: true,
      orderNumber: true,
      status: true,
      confirmationMethod: true,
      confirmationStatus: true,
      confirmationAgentId: true,
      confirmationAssignedAt: true,
      confirmationCompletedAt: true,
      callbackScheduledAt: true,
      confirmationNotes: true,
      confirmationFee: true,
      confirmationAgentEarning: true,
      quantity: true,
      unitSellingPrice: true,
      createdAt: true,
      partner: {
        select: { id: true, displayName: true, code: true },
      },
      customer: {
        select: {
          fullName: true,
          phone: true,
          governorate: true,
          city: true,
          address: true,
        },
      },
      confirmationAgent: {
        select: { id: true, firstName: true, lastName: true },
      },
      items: {
        select: { id: true, productName: true, quantity: true, unitPrice: true },
      },
      callAttempts: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          outcome: true,
          notes: true,
          callbackAt: true,
          createdAt: true,
          agent: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
}

/**
 * Compute real ledger-backed earnings for a Confirmation Agent.
 */
export async function getConfirmationAgentEarnings(agentId: string) {
  const [ledgerRows, payouts, confirmedOrders] = await Promise.all([
    prisma.confirmationAgentLedger.findMany({
      where: { agentId },
      orderBy: { createdAt: "desc" },
      include: {
        order: {
          select: {
            id: true,
            orderNumber: true,
            confirmationCompletedAt: true,
            customer: { select: { fullName: true } },
          },
        },
      },
    }),
    prisma.confirmationAgentPayout.findMany({
      where: { agentId },
      orderBy: { paidAt: "desc" },
      include: {
        paidBy: { select: { firstName: true, lastName: true } },
      },
    }),
    prisma.order.count({
      where: {
        confirmationAgentId: agentId,
        confirmationMethod: "PLATFORM_SERVICE",
        confirmationStatus: "CONFIRMED",
      },
    }),
  ]);

  const grossPayable = roundMoney(
    ledgerRows.reduce((acc, r) => acc.plus(d(r.amount)), d(0)),
  );
  const totalPaid = roundMoney(
    payouts.reduce((acc, p) => acc.plus(d(p.amount)), d(0)),
  );
  const remainingPayable = roundMoney(grossPayable.minus(totalPaid));

  return {
    confirmedOrdersCount: confirmedOrders,
    grossPayable,
    totalPaid,
    remainingPayable,
    ledgerRows,
    payouts,
  };
}
