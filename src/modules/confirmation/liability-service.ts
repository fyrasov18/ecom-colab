import {
  Prisma,
  type ConfirmationFeeStatus,
  type ConfirmationLiabilityDecision,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { d, roundMoney } from "@/lib/money";
import { recordAudit } from "@/modules/audit/service";
import { createLedgerEntry, recomputeWallet } from "@/modules/finance/ledger";
import { deriveWalletBalances } from "@/modules/finance/rules";
import { notifyPartnerAccount } from "@/modules/notifications/service";
import { ConfirmationError } from "./service";

type Db = Prisma.TransactionClient;

export const LIABILITY_DECISION_LABELS: Record<ConfirmationLiabilityDecision, string> = {
  PARTNER_FAULT: "Faute partenaire",
  CUSTOMER_REFUSAL: "Refus client (sans erreur externe)",
  AGENT_ERROR: "Erreur confirmatrice",
  LOGISTICS_FAILURE: "Défaillance logistique",
  PLATFORM_ERROR: "Erreur plateforme / système",
  UNDETERMINED: "Responsabilité indéterminée",
};

export const FEE_STATUS_LABELS: Record<ConfirmationFeeStatus, string> = {
  PENDING: "En attente de livraison",
  DUE: "Dû (à récupérer)",
  PARTIALLY_RECOVERED: "Partiellement récupéré",
  RECOVERED: "Récupéré",
  WAIVED: "Annulé / exonéré",
  PENDING_REVIEW: "En attente de décision admin",
};

export const WAIVER_DECISIONS: ConfirmationLiabilityDecision[] = [
  "AGENT_ERROR",
  "LOGISTICS_FAILURE",
  "PLATFORM_ERROR",
];

export const LIABLE_DECISIONS: ConfirmationLiabilityDecision[] = [
  "PARTNER_FAULT",
  "CUSTOMER_REFUSAL",
];

export const updateLiabilityDecisionSchema = z.object({
  orderId: z.string().min(1),
  decision: z.enum([
    "PARTNER_FAULT",
    "CUSTOMER_REFUSAL",
    "AGENT_ERROR",
    "LOGISTICS_FAILURE",
    "PLATFORM_ERROR",
    "UNDETERMINED",
  ]),
  reason: z
    .string()
    .trim()
    .min(5, "Une explication détaillée (min. 5 caractères) est obligatoire.")
    .max(1000),
});

/**
 * Recover outstanding DUE / PARTIALLY_RECOVERED confirmation fee liabilities
 * for a partner from their positive availableBalance, supporting partial
 * recovery and never allowing availableBalance to drop below 0.000 DT.
 */
export async function recoverPartnerLiabilities(
  tx: Db,
  partnerId: string,
  context: { sourceOrderId?: string | null; earningTransactionId?: string | null } = {},
) {
  // Serialize with any concurrent waiver/decision update on this partner's liabilities.
  if (typeof tx.$executeRaw === "function") {
    await tx.$executeRaw`
      SELECT id FROM "ConfirmationLiability"
      WHERE "partnerId" = ${partnerId}
        AND "feeStatus" IN ('DUE', 'PARTIALLY_RECOVERED')
      FOR UPDATE
    `;
  }

  const liabilities = await tx.confirmationLiability.findMany({
    where: {
      partnerId,
      decision: { in: LIABLE_DECISIONS },
      feeStatus: { in: ["DUE", "PARTIALLY_RECOVERED"] },
      remainingAmount: { gt: 0 },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      order: { select: { orderNumber: true } },
      _count: { select: { recoveries: true } },
    },
  });

  if (liabilities.length === 0) {
    return { totalRecovered: d(0), count: 0 };
  }

  const ledgerRows = await tx.financialTransaction.findMany({
    where: { partnerId },
    select: { type: true, status: true, amount: true, idempotencyKey: true },
  });
  let availablePool = deriveWalletBalances(ledgerRows).availableBalance;
  if (!availablePool.greaterThan(0)) {
    return { totalRecovered: d(0), count: 0 };
  }

  let totalRecovered = d(0);
  let count = 0;

  for (const liability of liabilities) {
    if (!availablePool.greaterThan(0)) break;

    const remaining = roundMoney(d(liability.remainingAmount));
    if (!remaining.greaterThan(0)) continue;

    const recover = roundMoney(
      remaining.lessThanOrEqualTo(availablePool) ? remaining : availablePool,
    );
    if (!recover.greaterThan(0)) continue;

    const seq = liability._count.recoveries + 1;
    const recoveryIdemKey = context.earningTransactionId
      ? `confirmation-recovery:${liability.id}:tx:${context.earningTransactionId}`
      : `confirmation-recovery:${liability.id}:seq:${seq}`;

    const existingRecovery = await tx.confirmationLiabilityRecovery.findUnique({
      where: { idempotencyKey: recoveryIdemKey },
    });
    if (existingRecovery) continue;

    const debitEntry = await createLedgerEntry(tx, {
      partnerId,
      orderId: liability.orderId,
      type: "ADJUSTMENT",
      amount: recover.negated(),
      status: "AVAILABLE",
      idempotencyKey: `confirmation-recovery-debit:${liability.id}:${seq}`,
      description: `Récupération frais confirmation — commande #${liability.order.orderNumber}`,
    });

    // Offset the corresponding PENDING CONFIRMATION_FEE so pendingBalance stays reconciled.
    await createLedgerEntry(tx, {
      partnerId,
      orderId: liability.orderId,
      type: "ADJUSTMENT",
      amount: recover,
      status: "PENDING",
      idempotencyKey: `confirmation-recovery-offset:${liability.id}:${seq}`,
      description: `Régularisation frais en attente — commande #${liability.order.orderNumber}`,
    });

    await tx.confirmationLiabilityRecovery.create({
      data: {
        liabilityId: liability.id,
        sourceOrderId: context.sourceOrderId ?? null,
        earningTransactionId: context.earningTransactionId ?? null,
        debitTransactionId: debitEntry.id,
        amount: new Prisma.Decimal(recover.toFixed(3)),
        idempotencyKey: recoveryIdemKey,
      },
    });

    const newRecovered = roundMoney(d(liability.recoveredAmount).plus(recover));
    const newRemaining = roundMoney(
      d(liability.originalFee).minus(newRecovered).minus(d(liability.waivedAmount)),
    );
    const nextStatus: ConfirmationFeeStatus = newRemaining.lessThanOrEqualTo(0)
      ? "RECOVERED"
      : "PARTIALLY_RECOVERED";

    await tx.confirmationLiability.update({
      where: { id: liability.id },
      data: {
        recoveredAmount: new Prisma.Decimal(newRecovered.toFixed(3)),
        remainingAmount: new Prisma.Decimal(
          (newRemaining.greaterThan(0) ? newRemaining : d(0)).toFixed(3),
        ),
        feeStatus: nextStatus,
      },
    });

    availablePool = roundMoney(availablePool.minus(recover));
    totalRecovered = roundMoney(totalRecovered.plus(recover));
    count += 1;
  }

  if (count > 0) {
    await recomputeWallet(tx, partnerId);
  }

  return { totalRecovered, count };
}

/**
 * Admin-only: review and update the financial liability decision for a
 * confirmed PLATFORM_SERVICE order. Creates immutable AuditLog + compensating
 * ledger entries on waivers without ever deleting/mutating original ledger rows.
 */
export async function updateConfirmationLiabilityDecision(
  adminUserId: string,
  rawInput: unknown,
) {
  const input = updateLiabilityDecisionSchema.parse(rawInput);

  return prisma.$transaction(async (tx) => {
    // Row-level lock serializes concurrent Admin waiver / decision updates and
    // prevents PostgreSQL P2002 / 25P02 aborted-transaction races.
    await tx.$executeRaw`
      SELECT id FROM "ConfirmationLiability"
      WHERE "orderId" = ${input.orderId}
      FOR UPDATE
    `;

    const liability = await tx.confirmationLiability.findUnique({
      where: { orderId: input.orderId },
      include: {
        order: { select: { id: true, orderNumber: true, partnerId: true } },
      },
    });

    if (!liability) {
      throw new ConfirmationError("Aucune fiche de responsabilité trouvée pour cette commande.");
    }

    const previousDecision = liability.decision;
    const previousFeeStatus = liability.feeStatus;
    const isWaiver = WAIVER_DECISIONS.includes(input.decision);
    const isLiable = LIABLE_DECISIONS.includes(input.decision);

    if (isWaiver && previousFeeStatus === "WAIVED") {
      // Idempotent repeat waiver request: do not create duplicate adjustments.
      return liability;
    }

    let waiverTransactionId: string | null = liability.waiverTransactionId;
    let nextFeeStatus: ConfirmationFeeStatus = liability.feeStatus;
    let nextRecoveredAmount = roundMoney(d(liability.recoveredAmount));
    let nextWaivedAmount = roundMoney(d(liability.waivedAmount));
    let nextRemainingAmount = roundMoney(d(liability.remainingAmount));

    if (isWaiver) {
      // Compensate any unrecovered PENDING portion + refund any already-recovered AVAILABLE portion.
      const remainingToCancel = roundMoney(d(liability.remainingAmount));
      const alreadyRecovered = roundMoney(d(liability.recoveredAmount));

      if (remainingToCancel.greaterThan(0)) {
        const pendingWaiver = await createLedgerEntry(tx, {
          partnerId: liability.partnerId,
          orderId: liability.orderId,
          type: "ADJUSTMENT",
          amount: remainingToCancel,
          status: "PENDING",
          idempotencyKey: `confirmation-waiver-pending:order:${liability.orderId}`,
          description: `Exonération frais confirmation (${LIABILITY_DECISION_LABELS[input.decision]}) — commande #${liability.order.orderNumber}`,
          createdById: adminUserId,
        });
        waiverTransactionId = pendingWaiver.id;
      }

      if (alreadyRecovered.greaterThan(0)) {
        const refundWaiver = await createLedgerEntry(tx, {
          partnerId: liability.partnerId,
          orderId: liability.orderId,
          type: "ADJUSTMENT",
          amount: alreadyRecovered,
          status: "AVAILABLE",
          idempotencyKey: `confirmation-waiver-refund:order:${liability.orderId}`,
          description: `Remboursement frais confirmation (${LIABILITY_DECISION_LABELS[input.decision]}) — commande #${liability.order.orderNumber}`,
          createdById: adminUserId,
        });
        waiverTransactionId = refundWaiver.id;
      }

      // Previously recovered amount is refunded via confirmation-waiver-refund,
      // so net recoveredAmount becomes 0.000 and originalFee = waivedAmount (1.200).
      nextRecoveredAmount = d(0);
      nextWaivedAmount = roundMoney(d(liability.originalFee));
      nextRemainingAmount = d(0);
      nextFeeStatus = "WAIVED";
      await recomputeWallet(tx, liability.partnerId);

      await notifyPartnerAccount(tx, liability.partnerId, {
        type: "CONFIRMATION",
        title: `Frais de confirmation exonérés — commande #${liability.order.orderNumber}`,
        body: `Les frais de confirmation (${roundMoney(d(liability.originalFee)).toFixed(3)} DT) ont été annulés (${LIABILITY_DECISION_LABELS[input.decision]}). Motif : ${input.reason}`,
        link: `/mes-commandes/${liability.orderId}`,
      });
    } else if (isLiable) {
      if (previousFeeStatus === "WAIVED") {
        throw new ConfirmationError(
          "Cette commande a déjà été exonérée. Utilisez un ajustement explicite si nécessaire.",
        );
      }
      if (nextRemainingAmount.greaterThan(0)) {
        nextFeeStatus = d(liability.recoveredAmount).greaterThan(0)
          ? "PARTIALLY_RECOVERED"
          : "DUE";
      } else {
        nextFeeStatus = "RECOVERED";
      }
    } else {
      // UNDETERMINED
      if (previousFeeStatus !== "RECOVERED" && previousFeeStatus !== "WAIVED") {
        nextFeeStatus = "PENDING_REVIEW";
      }
    }

    const updated = await tx.confirmationLiability.update({
      where: { id: liability.id },
      data: {
        decision: input.decision,
        feeStatus: nextFeeStatus,
        recoveredAmount: new Prisma.Decimal(nextRecoveredAmount.toFixed(3)),
        waivedAmount: new Prisma.Decimal(nextWaivedAmount.toFixed(3)),
        remainingAmount: new Prisma.Decimal(nextRemainingAmount.toFixed(3)),
        decisionReason: input.reason,
        decidedById: adminUserId,
        decidedAt: new Date(),
        waiverTransactionId,
      },
    });

    await recordAudit(tx, {
      actorId: adminUserId,
      action: "CONFIRMATION_LIABILITY_DECISION_CHANGED",
      entityType: "ConfirmationLiability",
      entityId: liability.id,
      before: {
        orderId: liability.orderId,
        decision: previousDecision,
        feeStatus: previousFeeStatus,
        remainingAmount: liability.remainingAmount.toString(),
      },
      after: {
        orderId: liability.orderId,
        decision: input.decision,
        feeStatus: nextFeeStatus,
        remainingAmount: nextRemainingAmount.toFixed(3),
        waiverTransactionId,
        reason: input.reason,
      },
    });

    // If partner is now liable and already has positive availableBalance, attempt recovery immediately.
    if (isLiable && nextRemainingAmount.greaterThan(0)) {
      await recoverPartnerLiabilities(tx, liability.partnerId);
    }

    return updated;
  });
}

export async function listConfirmationLiabilities(filters: {
  decision?: ConfirmationLiabilityDecision | "ALL";
  feeStatus?: ConfirmationFeeStatus | "ALL";
  partnerId?: string;
  agentId?: string;
  q?: string;
} = {}) {
  const and: Prisma.ConfirmationLiabilityWhereInput[] = [];
  if (filters.decision && filters.decision !== "ALL") {
    and.push({ decision: filters.decision });
  }
  if (filters.feeStatus && filters.feeStatus !== "ALL") {
    and.push({ feeStatus: filters.feeStatus });
  }
  if (filters.partnerId) and.push({ partnerId: filters.partnerId });
  if (filters.agentId) and.push({ agentId: filters.agentId });
  if (filters.q?.trim()) {
    const q = filters.q.trim();
    if (/^\d+$/.test(q)) {
      and.push({ order: { orderNumber: Number(q) } });
    } else {
      and.push({
        OR: [
          { partner: { displayName: { contains: q, mode: "insensitive" } } },
          { partner: { code: { contains: q, mode: "insensitive" } } },
        ],
      });
    }
  }

  return prisma.confirmationLiability.findMany({
    where: and.length > 0 ? { AND: and } : undefined,
    orderBy: [{ createdAt: "desc" }],
    take: 150,
    include: {
      order: {
        select: {
          id: true,
          orderNumber: true,
          status: true,
          confirmationStatus: true,
          createdAt: true,
        },
      },
      partner: {
        select: { id: true, displayName: true, code: true },
      },
      recoveries: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          amount: true,
          sourceOrderId: true,
          createdAt: true,
          sourceOrder: { select: { orderNumber: true } },
        },
      },
    },
  });
}

export async function getPartnerConfirmationFeeSummary(partnerId: string) {
  const liabilities = await prisma.confirmationLiability.findMany({
    where: { partnerId },
    orderBy: [{ createdAt: "desc" }],
    include: {
      order: { select: { id: true, orderNumber: true, status: true, createdAt: true } },
      recoveries: {
        orderBy: { createdAt: "asc" },
        include: { sourceOrder: { select: { orderNumber: true } } },
      },
    },
  });

  const outstandingTotal = roundMoney(
    liabilities
      .filter((l) => l.feeStatus === "DUE" || l.feeStatus === "PARTIALLY_RECOVERED")
      .reduce((acc, l) => acc.plus(d(l.remainingAmount)), d(0)),
  );

  return {
    outstandingTotal,
    liabilities,
  };
}
