import { describe, expect, it } from "vitest";
import {
  CONFIRMATION_AGENT_EARNING,
  CONFIRMATION_PLATFORM_REVENUE,
  CONFIRMATION_SERVICE_FEE,
  computeConfirmationServiceSplit,
} from "@/modules/confirmation/constants";
import { deriveWalletBalances } from "@/modules/finance/rules";
import { createOrderSchema } from "@/modules/orders/schemas";
import { checkTransition } from "@/modules/orders/transitions";
import {
  CONFIRMATION_PREFIXES,
  ROLE_HOME,
  isAdminRole,
  isConfirmationAgentRole,
  matchPrefix,
} from "@/lib/roles";
import { ROLE_DEFAULT_PERMISSIONS } from "@/lib/permissions";

describe("Confirmation Service — Financial Model & Invariants", () => {
  it("computes exact 1.200 DT split for 11.000 DT contribution (4.400 / 6.600)", () => {
    const contribution = 11.0;
    const grossPartner = 4.4;
    const originalPlatformShare = 6.6;

    const split = computeConfirmationServiceSplit(grossPartner, originalPlatformShare);
    expect(split.eligible).toBe(true);
    if (!split.eligible) return;

    expect(split.serviceFee.toFixed(3)).toBe("1.200");
    expect(split.netPartnerEarning.toFixed(3)).toBe("3.200");
    expect(split.agentEarning.toFixed(3)).toBe("1.000");
    expect(split.platformServiceRevenue.toFixed(3)).toBe("0.200");
    expect(split.platformTotalShare.toFixed(3)).toBe("6.800");

    // Invariant: Partner Net + Agent Earnings + Platform Total Share = Original Contribution
    const sum = split.netPartnerEarning
      .plus(split.agentEarning)
      .plus(split.platformTotalShare);
    expect(sum.toFixed(3)).toBe(contribution.toFixed(3));
  });

  it("blocks PLATFORM_SERVICE when gross partner commission < 1.200 DT (insufficient commission protection)", () => {
    const split = computeConfirmationServiceSplit(1.199, 5.801);
    expect(split.eligible).toBe(false);
    if (split.eligible) return;
    expect(split.reason).toContain("1.200 DT");
  });

  it("allows PLATFORM_SERVICE when gross partner commission === 1.200 DT (net = 0.000 DT)", () => {
    const split = computeConfirmationServiceSplit(1.2, 6.0);
    expect(split.eligible).toBe(true);
    if (!split.eligible) return;
    expect(split.netPartnerEarning.toFixed(3)).toBe("0.000");
  });

  it("derives exact wallet balance without double-deducting CONFIRMATION_FEE", () => {
    const balances = deriveWalletBalances([
      { type: "CONFIRMATION_FEE", status: "AVAILABLE", amount: "-1.200" },
      { type: "PARTNER_EARNING", status: "AVAILABLE", amount: "4.400" },
    ]);

    expect(balances.availableBalance.toFixed(3)).toBe("3.200");
    expect(balances.totalEarned.toFixed(3)).toBe("3.200");
    expect(balances.pendingBalance.toFixed(3)).toBe("0.000");
  });

  it("constants match mandatory 1.200 = 1.000 + 0.200 breakdown", () => {
    expect(CONFIRMATION_SERVICE_FEE.toFixed(3)).toBe("1.200");
    expect(CONFIRMATION_AGENT_EARNING.toFixed(3)).toBe("1.000");
    expect(CONFIRMATION_PLATFORM_REVENUE.toFixed(3)).toBe("0.200");
    expect(
      CONFIRMATION_AGENT_EARNING.plus(CONFIRMATION_PLATFORM_REVENUE).equals(
        CONFIRMATION_SERVICE_FEE,
      ),
    ).toBe(true);
  });
});

describe("Confirmation Service — Order Creation Schema & Transitions", () => {
  const baseInput = {
    productId: "prod_1",
    quantity: 1,
    customerFullName: "Amira Ben Ali",
    phone: "22334455",
    governorate: "Tunis",
    city: "La Marsa",
    address: "12 Rue de la République",
  };

  it("requires explicit confirmation attestation for PARTNER method", () => {
    const fail = createOrderSchema.safeParse({
      ...baseInput,
      confirmationMethod: "PARTNER",
    });
    expect(fail.success).toBe(false);

    const pass = createOrderSchema.safeParse({
      ...baseInput,
      confirmationMethod: "PARTNER",
      confirmed: "on",
    });
    expect(pass.success).toBe(true);
  });

  it("accepts PLATFORM_SERVICE without partner phone confirmation checkbox", () => {
    const pass = createOrderSchema.safeParse({
      ...baseInput,
      confirmationMethod: "PLATFORM_SERVICE",
    });
    expect(pass.success).toBe(true);
  });

  it("prevents PENDING_CONFIRMATION orders from entering Logistics directly", () => {
    const toValidated = checkTransition("PENDING_CONFIRMATION", "VALIDATED", "ADMIN", null);
    expect(toValidated.ok).toBe(false);

    const toPreparing = checkTransition("PENDING_CONFIRMATION", "PREPARING", "SUPER_ADMIN", null);
    expect(toPreparing.ok).toBe(false);

    const toCancelled = checkTransition("PENDING_CONFIRMATION", "CANCELLED", "PARTNER", null);
    expect(toCancelled.ok).toBe(true);
  });
});

describe("Confirmation Service — RBAC & Role Isolation", () => {
  it("isolates CONFIRMATION_AGENT from admin, partner, and chat routes", () => {
    expect(ROLE_HOME.CONFIRMATION_AGENT).toBe("/confirmation");
    expect(isAdminRole("CONFIRMATION_AGENT")).toBe(false);
    expect(isConfirmationAgentRole("CONFIRMATION_AGENT")).toBe(true);
    expect(ROLE_DEFAULT_PERMISSIONS.CONFIRMATION_AGENT).toEqual([]);
    expect(matchPrefix("/confirmation", CONFIRMATION_PREFIXES)).toBe(true);
    expect(matchPrefix("/confirmation/gains", CONFIRMATION_PREFIXES)).toBe(true);
    expect(matchPrefix("/dashboard", CONFIRMATION_PREFIXES)).toBe(false);
  });
});
