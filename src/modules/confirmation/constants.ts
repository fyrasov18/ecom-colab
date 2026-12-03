import type {
  CallAttemptOutcome,
  ConfirmationMethod,
  ConfirmationStatus,
} from "@prisma/client";
import Decimal from "decimal.js";
import { d, roundMoney } from "@/lib/money";

export const CONFIRMATION_SERVICE_FEE = new Decimal("1.200");
export const CONFIRMATION_AGENT_EARNING = new Decimal("1.000");
export const CONFIRMATION_PLATFORM_REVENUE = new Decimal("0.200");

export const CONFIRMATION_SERVICE_FEE_NUM = 1.2;
export const CONFIRMATION_AGENT_EARNING_NUM = 1.0;
export const CONFIRMATION_PLATFORM_REVENUE_NUM = 0.2;

export type ConfirmationSplitResult =
  | {
      eligible: true;
      grossPartnerEarning: Decimal;
      serviceFee: Decimal;
      netPartnerEarning: Decimal;
      agentEarning: Decimal;
      platformServiceRevenue: Decimal;
      originalPlatformShare: Decimal;
      platformTotalShare: Decimal;
    }
  | {
      eligible: false;
      reason: string;
      grossPartnerEarning: Decimal;
      serviceFee: Decimal;
    };

export type ConfirmationPricingInput = {
  serviceFee: Decimal | number | string;
  agentEarning: Decimal | number | string;
  platformRevenue: Decimal | number | string;
};

/**
 * Pure financial split for Ecom Partner Confirmation Service.
 *
 * Invariants:
 *   Partner Net Commission = Partner Gross Commission - Service Fee
 *   Service Fee            = Agent Earnings + Platform Service Revenue
 *   Platform Total Share   = Original Platform Share + Platform Service Revenue
 *   Partner Net + Agent Earnings + Platform Total Share = Original Contribution
 *
 * Insufficient Commission Protection:
 *   If grossPartnerEarning < serviceFee, PLATFORM_SERVICE is ineligible.
 */
export function computeConfirmationServiceSplit(
  grossPartnerEarningInput: Decimal | number | string,
  originalPlatformShareInput: Decimal | number | string,
  pricing: ConfirmationPricingInput = {
    serviceFee: CONFIRMATION_SERVICE_FEE,
    agentEarning: CONFIRMATION_AGENT_EARNING,
    platformRevenue: CONFIRMATION_PLATFORM_REVENUE,
  },
): ConfirmationSplitResult {
  const grossPartnerEarning = roundMoney(d(grossPartnerEarningInput));
  const originalPlatformShare = roundMoney(d(originalPlatformShareInput));
  const serviceFee = roundMoney(d(pricing.serviceFee));
  const agentEarning = roundMoney(d(pricing.agentEarning));
  const platformServiceRevenue = roundMoney(d(pricing.platformRevenue));

  if (grossPartnerEarning.lessThan(serviceFee)) {
    return {
      eligible: false,
      reason: `La commission brute du partenaire est inférieure à ${serviceFee.toFixed(3)} DT. Le service de confirmation ne peut pas être sélectionné.`,
      grossPartnerEarning,
      serviceFee,
    };
  }

  const netPartnerEarning = roundMoney(grossPartnerEarning.minus(serviceFee));
  const platformTotalShare = roundMoney(
    originalPlatformShare.plus(platformServiceRevenue),
  );

  return {
    eligible: true,
    grossPartnerEarning,
    serviceFee,
    netPartnerEarning,
    agentEarning,
    platformServiceRevenue,
    originalPlatformShare,
    platformTotalShare,
  };
}

export const CONFIRMATION_METHOD_LABELS: Record<ConfirmationMethod, string> = {
  PARTNER: "Confirmation par le partenaire",
  PLATFORM_SERVICE: "Confirmation par notre service",
};

export const CONFIRMATION_STATUS_LABELS: Record<ConfirmationStatus, string> = {
  PENDING_CONFIRMATION: "En attente de confirmation",
  IN_PROGRESS: "En cours de traitement",
  CALLBACK_REQUESTED: "Rappel demandé",
  CONFIRMED: "Confirmée",
  REFUSED: "Refusée",
  UNREACHABLE: "Injoignable",
  CANCELLED: "Annulée",
};

export const CONFIRMATION_STATUS_CLASSES: Record<ConfirmationStatus, string> = {
  PENDING_CONFIRMATION: "border-transparent bg-amber-100 text-amber-800",
  IN_PROGRESS: "border-transparent bg-blue-100 text-blue-800",
  CALLBACK_REQUESTED: "border-transparent bg-purple-100 text-purple-800",
  CONFIRMED: "border-transparent bg-emerald-100 text-emerald-800",
  REFUSED: "border-transparent bg-rose-100 text-rose-800",
  UNREACHABLE: "border-transparent bg-orange-100 text-orange-800",
  CANCELLED: "border-transparent bg-slate-100 text-slate-700",
};

export const CALL_OUTCOME_LABELS: Record<CallAttemptOutcome, string> = {
  NO_ANSWER: "Pas de réponse",
  BUSY: "Ligne occupée",
  WRONG_NUMBER: "Numéro erroné",
  CALLBACK_REQUESTED: "Rappel demandé",
  CONFIRMED: "Confirmée par le client",
  REFUSED: "Refusée par le client",
  UNREACHABLE: "Client injoignable",
};

export const ACTIVE_CONFIRMATION_STATUSES: ConfirmationStatus[] = [
  "PENDING_CONFIRMATION",
  "IN_PROGRESS",
  "CALLBACK_REQUESTED",
];
