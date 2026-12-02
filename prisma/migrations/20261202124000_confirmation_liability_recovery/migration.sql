-- CreateEnum
CREATE TYPE "ConfirmationLiabilityDecision" AS ENUM ('PARTNER_FAULT', 'CUSTOMER_REFUSAL', 'AGENT_ERROR', 'LOGISTICS_FAILURE', 'PLATFORM_ERROR', 'UNDETERMINED');

-- CreateEnum
CREATE TYPE "ConfirmationFeeStatus" AS ENUM ('PENDING', 'DUE', 'PARTIALLY_RECOVERED', 'RECOVERED', 'WAIVED', 'PENDING_REVIEW');

-- CreateTable
CREATE TABLE "ConfirmationLiability" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "agentId" TEXT,
    "decision" "ConfirmationLiabilityDecision" NOT NULL DEFAULT 'UNDETERMINED',
    "feeStatus" "ConfirmationFeeStatus" NOT NULL DEFAULT 'PENDING',
    "originalFee" DECIMAL(12,3) NOT NULL DEFAULT 1.200,
    "recoveredAmount" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "waivedAmount" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "remainingAmount" DECIMAL(12,3) NOT NULL DEFAULT 1.200,
    "decisionReason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "waiverTransactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfirmationLiability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfirmationLiabilityRecovery" (
    "id" TEXT NOT NULL,
    "liabilityId" TEXT NOT NULL,
    "sourceOrderId" TEXT,
    "earningTransactionId" TEXT,
    "debitTransactionId" TEXT,
    "amount" DECIMAL(12,3) NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConfirmationLiabilityRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConfirmationLiability_orderId_key" ON "ConfirmationLiability"("orderId");

-- CreateIndex
CREATE INDEX "ConfirmationLiability_partnerId_feeStatus_createdAt_idx" ON "ConfirmationLiability"("partnerId", "feeStatus", "createdAt");

-- CreateIndex
CREATE INDEX "ConfirmationLiability_decision_feeStatus_idx" ON "ConfirmationLiability"("decision", "feeStatus");

-- CreateIndex
CREATE UNIQUE INDEX "ConfirmationLiabilityRecovery_idempotencyKey_key" ON "ConfirmationLiabilityRecovery"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ConfirmationLiabilityRecovery_liabilityId_createdAt_idx" ON "ConfirmationLiabilityRecovery"("liabilityId", "createdAt");

-- AddForeignKey
ALTER TABLE "ConfirmationLiability" ADD CONSTRAINT "ConfirmationLiability_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationLiability" ADD CONSTRAINT "ConfirmationLiability_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationLiabilityRecovery" ADD CONSTRAINT "ConfirmationLiabilityRecovery_liabilityId_fkey" FOREIGN KEY ("liabilityId") REFERENCES "ConfirmationLiability"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationLiabilityRecovery" ADD CONSTRAINT "ConfirmationLiabilityRecovery_sourceOrderId_fkey" FOREIGN KEY ("sourceOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
