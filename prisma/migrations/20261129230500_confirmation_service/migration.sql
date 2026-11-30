-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'CONFIRMATION_AGENT';

-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE 'PENDING_CONFIRMATION';

-- AlterEnum
ALTER TYPE "FinancialTransactionType" ADD VALUE 'CONFIRMATION_FEE';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'CONFIRMATION';

-- CreateEnum
CREATE TYPE "ConfirmationMethod" AS ENUM ('PARTNER', 'PLATFORM_SERVICE');

-- CreateEnum
CREATE TYPE "ConfirmationStatus" AS ENUM ('PENDING_CONFIRMATION', 'IN_PROGRESS', 'CALLBACK_REQUESTED', 'CONFIRMED', 'REFUSED', 'UNREACHABLE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CallAttemptOutcome" AS ENUM ('NO_ANSWER', 'BUSY', 'WRONG_NUMBER', 'CALLBACK_REQUESTED', 'CONFIRMED', 'REFUSED', 'UNREACHABLE');

-- CreateEnum
CREATE TYPE "ConfirmationLedgerType" AS ENUM ('CONFIRMATION_EARNING', 'ADJUSTMENT');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "callbackScheduledAt" TIMESTAMP(3),
ADD COLUMN     "confirmationAgentEarning" DECIMAL(12,3) NOT NULL DEFAULT 0,
ADD COLUMN     "confirmationAgentId" TEXT,
ADD COLUMN     "confirmationAssignedAt" TIMESTAMP(3),
ADD COLUMN     "confirmationCompletedAt" TIMESTAMP(3),
ADD COLUMN     "confirmationFee" DECIMAL(12,3) NOT NULL DEFAULT 0,
ADD COLUMN     "confirmationMethod" "ConfirmationMethod" NOT NULL DEFAULT 'PARTNER',
ADD COLUMN     "confirmationNotes" TEXT,
ADD COLUMN     "confirmationPlatformRevenue" DECIMAL(12,3) NOT NULL DEFAULT 0,
ADD COLUMN     "confirmationStatus" "ConfirmationStatus" NOT NULL DEFAULT 'CONFIRMED',
ADD COLUMN     "confirmedByUserId" TEXT,
ADD COLUMN     "grossPartnerEarning" DECIMAL(12,3),
ADD COLUMN     "netPartnerEarning" DECIMAL(12,3);

-- CreateTable
CREATE TABLE "ConfirmationCallAttempt" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "outcome" "CallAttemptOutcome" NOT NULL,
    "notes" TEXT,
    "callbackAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConfirmationCallAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfirmationAgentLedger" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "orderId" TEXT,
    "partnerId" TEXT,
    "type" "ConfirmationLedgerType" NOT NULL,
    "amount" DECIMAL(12,3) NOT NULL,
    "serviceFee" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "platformRevenue" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "description" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConfirmationAgentLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfirmationAgentPayout" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "amount" DECIMAL(12,3) NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "paidById" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConfirmationAgentPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Order_confirmationMethod_confirmationStatus_createdAt_idx" ON "Order"("confirmationMethod", "confirmationStatus", "createdAt");

-- CreateIndex
CREATE INDEX "Order_confirmationAgentId_confirmationStatus_idx" ON "Order"("confirmationAgentId", "confirmationStatus");

-- CreateIndex
CREATE INDEX "ConfirmationCallAttempt_orderId_createdAt_idx" ON "ConfirmationCallAttempt"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "ConfirmationCallAttempt_agentId_createdAt_idx" ON "ConfirmationCallAttempt"("agentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ConfirmationAgentLedger_idempotencyKey_key" ON "ConfirmationAgentLedger"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ConfirmationAgentLedger_agentId_createdAt_idx" ON "ConfirmationAgentLedger"("agentId", "createdAt");

-- CreateIndex
CREATE INDEX "ConfirmationAgentLedger_orderId_idx" ON "ConfirmationAgentLedger"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "ConfirmationAgentPayout_idempotencyKey_key" ON "ConfirmationAgentPayout"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ConfirmationAgentPayout_agentId_paidAt_idx" ON "ConfirmationAgentPayout"("agentId", "paidAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_confirmationAgentId_fkey" FOREIGN KEY ("confirmationAgentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_confirmedByUserId_fkey" FOREIGN KEY ("confirmedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationCallAttempt" ADD CONSTRAINT "ConfirmationCallAttempt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationCallAttempt" ADD CONSTRAINT "ConfirmationCallAttempt_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationAgentLedger" ADD CONSTRAINT "ConfirmationAgentLedger_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationAgentLedger" ADD CONSTRAINT "ConfirmationAgentLedger_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationAgentLedger" ADD CONSTRAINT "ConfirmationAgentLedger_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationAgentPayout" ADD CONSTRAINT "ConfirmationAgentPayout_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfirmationAgentPayout" ADD CONSTRAINT "ConfirmationAgentPayout_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
