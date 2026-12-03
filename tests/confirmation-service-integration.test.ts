import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

/**
 * Stateful in-memory DB harness for Confirmation Service integration tests.
 * Exercises actual service functions (`claimConfirmationOrder`, `confirmServiceOrder`,
 * `markServiceOrderNegative`, `createPartnerEarning`, `getLaneOrders`) with real
 * conditional `updateMany` locking, `idempotencyKey` uniqueness, and ledger math.
 */
const { state, mockPrisma } = vi.hoisted(() => {
  type OrderRow = {
    id: string;
    orderNumber: number;
    partnerId: string;
    status: string;
    confirmationMethod: string;
    confirmationStatus: string;
    confirmationAgentId: string | null;
    confirmationAssignedAt: Date | null;
    confirmedByUserId: string | null;
    confirmationCompletedAt: Date | null;
    confirmationFee: Prisma.Decimal;
    confirmationAgentEarning: Prisma.Decimal;
    confirmationPlatformRevenue: Prisma.Decimal;
    grossPartnerEarning: Prisma.Decimal | null;
    netPartnerEarning: Prisma.Decimal | null;
    partnerEarning: Prisma.Decimal;
    platformShare: Prisma.Decimal;
    contribution: Prisma.Decimal;
    deliveryCost: Prisma.Decimal;
    settlementDueAt: Date | null;
    earningStatus: string;
    partnerConfirmedAt: Date | null;
    initialSnapshot: unknown;
    finalSnapshot: unknown;
    confirmationNotes: string | null;
    items: { id: string; productId: string; quantity: number }[];
  };

  const state = {
    users: new Map<string, { id: string; role: string; status: string }>(),
    orders: new Map<string, OrderRow>(),
    products: new Map<string, { id: string; stockQuantity: number }>(),
    financialTransactions: [] as {
      id: string;
      partnerId: string;
      orderId: string | null;
      type: string;
      amount: Prisma.Decimal;
      status: string;
      idempotencyKey: string;
      availableAt?: Date | null;
      description: string | null;
      createdById: string | null;
    }[],
    agentLedger: [] as {
      id: string;
      agentId: string;
      orderId: string | null;
      partnerId: string | null;
      type: string;
      amount: Prisma.Decimal;
      serviceFee: Prisma.Decimal;
      platformRevenue: Prisma.Decimal;
      idempotencyKey: string;
    }[],
    liabilities: [] as {
      id: string;
      orderId: string;
      partnerId: string;
      agentId: string | null;
      decision: string;
      feeStatus: string;
      originalFee: Prisma.Decimal;
      recoveredAmount: Prisma.Decimal;
      waivedAmount: Prisma.Decimal;
      remainingAmount: Prisma.Decimal;
    }[],
    liabilityRecoveries: [] as { id: string; liabilityId: string; idempotencyKey: string }[],
    wallets: new Map<string, Record<string, unknown>>(),
    callAttempts: [] as Record<string, unknown>[],
    statusHistory: [] as Record<string, unknown>[],
    notifications: [] as Record<string, unknown>[],
    audits: [] as Record<string, unknown>[],
    claimRaceFlip: false,
  };

  const matchesOrderWhere = (o: OrderRow, where: Record<string, unknown>): boolean => {
    if (where.id && o.id !== where.id) return false;
    if (where.status) {
      if (typeof where.status === "string" && o.status !== where.status) return false;
      if (typeof where.status === "object" && where.status !== null && "in" in where.status) {
        if (!(where.status as { in: string[] }).in.includes(o.status)) return false;
      }
    }
    if (where.confirmationMethod && o.confirmationMethod !== where.confirmationMethod) {
      return false;
    }
    if (where.confirmationAgentId === null && o.confirmationAgentId !== null) return false;
    if (
      typeof where.confirmationAgentId === "string" &&
      o.confirmationAgentId !== where.confirmationAgentId
    ) {
      return false;
    }
    if (where.confirmationStatus) {
      if (
        typeof where.confirmationStatus === "string" &&
        o.confirmationStatus !== where.confirmationStatus
      ) {
        return false;
      }
      if (
        typeof where.confirmationStatus === "object" &&
        where.confirmationStatus !== null &&
        "in" in where.confirmationStatus
      ) {
        if (!(where.confirmationStatus as { in: string[] }).in.includes(o.confirmationStatus)) {
          return false;
        }
      }
    }
    return true;
  };

  const txClient = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return state.users.get(where.id) ?? null;
      }),
      findMany: vi.fn(async ({ where }: { where?: { role?: string; status?: string } }) => {
        return [...state.users.values()].filter(
          (u) => (!where?.role || u.role === where.role) && (!where?.status || u.status === where.status),
        );
      }),
    },
    order: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return state.orders.get(where.id) ?? null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const row = state.orders.get(where.id);
        if (!row) throw new Error(`Order ${where.id} not found`);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = state.orders.get(where.id);
        if (!row) throw new Error(`Order ${where.id} not found`);
        Object.assign(row, data);
        return row;
      }),
      updateMany: vi.fn(
        async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          // Optional concurrency simulation: another agent claims right before updateMany executes.
          if (state.claimRaceFlip && where.confirmationAgentId === null && typeof where.id === "string") {
            const target = state.orders.get(where.id);
            if (target) {
              target.confirmationAgentId = "agent-winner";
              target.confirmationStatus = "IN_PROGRESS";
            }
            state.claimRaceFlip = false;
          }

          let count = 0;
          for (const o of state.orders.values()) {
            if (matchesOrderWhere(o, where)) {
              for (const [k, v] of Object.entries(data)) {
                if (v !== undefined) {
                  (o as Record<string, unknown>)[k] = v;
                }
              }
              count += 1;
            }
          }
          return { count };
        },
      ),
      count: vi.fn(async ({ where }: { where: { AND?: Record<string, unknown>[] } }) => {
        return [...state.orders.values()].filter((o) => {
          if (where.AND) {
            return where.AND.every((clause) => {
              if ("NOT" in clause) {
                const isUnconfirmedPlatform =
                  o.confirmationMethod === "PLATFORM_SERVICE" &&
                  o.confirmationStatus !== "CONFIRMED";
                return !isUnconfirmedPlatform;
              }
              return matchesOrderWhere(o, clause);
            });
          }
          return true;
        }).length;
      }),
      findMany: vi.fn(async ({ where }: { where: { AND?: Record<string, unknown>[] } }) => {
        return [...state.orders.values()].filter((o) => {
          if (where.AND) {
            return where.AND.every((clause) => {
              if ("NOT" in clause) {
                const isUnconfirmedPlatform =
                  o.confirmationMethod === "PLATFORM_SERVICE" &&
                  o.confirmationStatus !== "CONFIRMED";
                return !isUnconfirmedPlatform;
              }
              return matchesOrderWhere(o, clause);
            });
          }
          return true;
        });
      }),
    },
    product: {
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: { stockQuantity: { increment: number } };
        }) => {
          const p = state.products.get(where.id);
          if (p) p.stockQuantity += data.stockQuantity.increment;
          return p;
        },
      ),
    },
    confirmationCallAttempt: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const entry = { id: `call-${state.callAttempts.length + 1}`, ...data };
        state.callAttempts.push(entry);
        return entry;
      }),
    },
    orderStatusHistory: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.statusHistory.push(data);
        return data;
      }),
    },
    financialTransaction: {
      findUnique: vi.fn(async ({ where }: { where: { idempotencyKey: string } }) => {
        return (
          state.financialTransactions.find((t) => t.idempotencyKey === where.idempotencyKey) ?? null
        );
      }),
      findMany: vi.fn(async ({ where }: { where: { partnerId?: string; orderId?: string } }) => {
        return state.financialTransactions.filter(
          (t) =>
            (!where.partnerId || t.partnerId === where.partnerId) &&
            (!where.orderId || t.orderId === where.orderId),
        );
      }),
      create: vi.fn(async ({ data }: { data: (typeof state.financialTransactions)[number] }) => {
        if (state.financialTransactions.some((t) => t.idempotencyKey === data.idempotencyKey)) {
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
            code: "P2002",
            clientVersion: "6.19.3",
          });
        }
        const row = { ...data, id: `ft-${state.financialTransactions.length + 1}` };
        state.financialTransactions.push(row);
        return row;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { orderId?: string; type?: string; status?: string; availableAt?: Date | null };
          data: { availableAt?: Date | null };
        }) => {
          let count = 0;
          for (const ft of state.financialTransactions) {
            if (
              (!where.orderId || ft.orderId === where.orderId) &&
              (!where.type || ft.type === where.type) &&
              (!where.status || ft.status === where.status) &&
              (where.availableAt === undefined || (ft.availableAt ?? null) === where.availableAt)
            ) {
              if (data.availableAt !== undefined) ft.availableAt = data.availableAt;
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
    confirmationAgentLedger: {
      findUnique: vi.fn(async ({ where }: { where: { idempotencyKey: string } }) => {
        return state.agentLedger.find((l) => l.idempotencyKey === where.idempotencyKey) ?? null;
      }),
      create: vi.fn(async ({ data }: { data: (typeof state.agentLedger)[number] }) => {
        if (state.agentLedger.some((l) => l.idempotencyKey === data.idempotencyKey)) {
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
            code: "P2002",
            clientVersion: "6.19.3",
          });
        }
        const row = { ...data, id: `cal-${state.agentLedger.length + 1}` };
        state.agentLedger.push(row);
        return row;
      }),
      findMany: vi.fn(async ({ where }: { where: { agentId: string } }) => {
        return state.agentLedger.filter((l) => l.agentId === where.agentId);
      }),
    },
    confirmationAgentPayout: {
      findMany: vi.fn(async () => [
        {
          id: "pay-1",
          agentId: "agent-1",
          amount: new Prisma.Decimal("0.400"),
          paymentMethod: "Virement",
          paidAt: new Date(),
          paidBy: { firstName: "Admin", lastName: "Test" },
        },
      ]),
    },
    confirmationLiability: {
      findUnique: vi.fn(async ({ where }: { where: { orderId: string } }) => {
        return state.liabilities.find((l) => l.orderId === where.orderId) ?? null;
      }),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: (typeof state.liabilities)[number] }) => {
        const row = { ...data, id: `liab-${state.liabilities.length + 1}` };
        state.liabilities.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = state.liabilities.find((l) => l.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      }),
    },
    confirmationLiabilityRecovery: {
      findUnique: vi.fn(async ({ where }: { where: { idempotencyKey: string } }) => {
        return state.liabilityRecoveries.find((r) => r.idempotencyKey === where.idempotencyKey) ?? null;
      }),
      create: vi.fn(async ({ data }: { data: { liabilityId: string; idempotencyKey: string } }) => {
        const row = { ...data, id: `rec-${state.liabilityRecoveries.length + 1}` };
        state.liabilityRecoveries.push(row);
        return row;
      }),
    },
    wallet: {
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { partnerId: string };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          const next = state.wallets.has(where.partnerId) ? { ...update } : { ...create };
          state.wallets.set(where.partnerId, next);
          return next;
        },
      ),
    },
    notification: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.notifications.push(data);
        return data;
      }),
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        state.notifications.push(...data);
        return { count: data.length };
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.audits.push(data);
        return data;
      }),
    },
  };

  const mockPrisma = {
    ...txClient,
    $transaction: vi.fn(async (fn: (tx: typeof txClient) => Promise<unknown>) => fn(txClient)),
  };

  return { state, mockPrisma };
});

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/modules/push/service", () => ({
  dispatchPartnerPushEvent: vi.fn(async () => undefined),
  dispatchAdminPushEvent: vi.fn(async () => undefined),
}));
vi.mock("@/modules/notifications/service", () => ({
  notifyPartnerAccount: vi.fn(async (_tx: unknown, partnerId: string, payload: Record<string, unknown>) => {
    state.notifications.push({ scope: "partner", partnerId, ...payload });
  }),
  notifyBackOffice: vi.fn(async (_tx: unknown, payload: Record<string, unknown>) => {
    state.notifications.push({ scope: "backoffice", ...payload });
  }),
}));

import {
  claimConfirmationOrder,
  confirmServiceOrder,
  ConfirmationError,
  getConfirmationAgentEarnings,
  markServiceOrderNegative,
} from "@/modules/confirmation/service";
import { createLedgerEntry, createPartnerEarning } from "@/modules/finance/ledger";
import { deriveWalletBalances } from "@/modules/finance/rules";
import { getLane, getLaneOrders } from "@/modules/logistics/queries";

function seedOrder(overrides: Partial<Parameters<typeof state.orders.set>[1]> = {}) {
  const order = {
    id: "ord-1",
    orderNumber: 1001,
    partnerId: "partner-1",
    status: "PENDING_CONFIRMATION",
    confirmationMethod: "PLATFORM_SERVICE",
    confirmationStatus: "PENDING_CONFIRMATION",
    confirmationAgentId: null,
    confirmationAssignedAt: null,
    confirmedByUserId: null,
    confirmationCompletedAt: null,
    confirmationFee: new Prisma.Decimal("1.200"),
    confirmationAgentEarning: new Prisma.Decimal("1.000"),
    confirmationPlatformRevenue: new Prisma.Decimal("0.200"),
    grossPartnerEarning: new Prisma.Decimal("4.400"),
    netPartnerEarning: new Prisma.Decimal("3.200"),
    partnerEarning: new Prisma.Decimal("4.40"),
    platformShare: new Prisma.Decimal("6.60"),
    contribution: new Prisma.Decimal("11.00"),
    deliveryCost: new Prisma.Decimal("7.00"),
    settlementDueAt: new Date("2026-12-10T00:00:00Z"),
    earningStatus: "NONE",
    partnerConfirmedAt: null,
    initialSnapshot: { contribution: 11 },
    finalSnapshot: null,
    confirmationNotes: null,
    items: [{ id: "item-1", productId: "prod-1", quantity: 2 }],
    ...overrides,
  };
  state.orders.set(order.id, order);
  return order;
}

describe("Confirmation Service — Service & Financial Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.users.clear();
    state.orders.clear();
    state.products.clear();
    state.financialTransactions.length = 0;
    state.agentLedger.length = 0;
    state.liabilities.length = 0;
    state.liabilityRecoveries.length = 0;
    state.wallets.clear();
    state.callAttempts.length = 0;
    state.statusHistory.length = 0;
    state.notifications.length = 0;
    state.audits.length = 0;
    state.claimRaceFlip = false;

    state.users.set("agent-1", { id: "agent-1", role: "CONFIRMATION_AGENT", status: "ACTIVE" });
    state.users.set("agent-2", { id: "agent-2", role: "CONFIRMATION_AGENT", status: "ACTIVE" });
    state.products.set("prod-1", { id: "prod-1", stockQuantity: 10 });
  });

  it("prevents concurrent order assignment when two agents race to claim the same order", async () => {
    seedOrder();
    // Simulate agent-winner claiming the order between findUnique and conditional updateMany
    state.claimRaceFlip = true;

    await expect(
      claimConfirmationOrder({ orderId: "ord-1" }, { id: "agent-1", role: "CONFIRMATION_AGENT" }),
    ).rejects.toThrow(ConfirmationError);

    expect(state.orders.get("ord-1")?.confirmationAgentId).toBe("agent-winner");
  });

  it("prevents duplicate confirmation and creates exactly one set of financial entries", async () => {
    seedOrder({
      confirmationStatus: "IN_PROGRESS",
      confirmationAgentId: "agent-1",
    });

    const confirmed = await confirmServiceOrder(
      { orderId: "ord-1", notes: "Client confirmé" },
      { id: "agent-1", role: "CONFIRMATION_AGENT" },
    );
    expect(confirmed.status).toBe("CONFIRMED");
    expect(confirmed.confirmationStatus).toBe("CONFIRMED");

    // Second confirmation attempt must fail
    await expect(
      confirmServiceOrder({ orderId: "ord-1" }, { id: "agent-1", role: "CONFIRMATION_AGENT" }),
    ).rejects.toThrow("Cette commande est déjà confirmée.");

    // Exactly 1 partner debit (-1.200 DT) and 1 agent ledger credit (+1.000 DT, +0.200 platform)
    expect(state.financialTransactions).toHaveLength(1);
    expect(state.financialTransactions[0].type).toBe("CONFIRMATION_FEE");
    expect(state.financialTransactions[0].amount.toFixed(3)).toBe("-1.200");

    expect(state.agentLedger).toHaveLength(1);
    expect(state.agentLedger[0].amount.toFixed(3)).toBe("1.000");
    expect(state.agentLedger[0].platformRevenue.toFixed(3)).toBe("0.200");
  });

  it("prevents duplicate financial transactions on retry and avoids double-deduction at delivery", async () => {
    seedOrder({
      confirmationStatus: "IN_PROGRESS",
      confirmationAgentId: "agent-1",
    });

    await confirmServiceOrder({ orderId: "ord-1" }, { id: "agent-1", role: "CONFIRMATION_AGENT" });

    // Immediately after confirmation: fee is PENDING (availableBalance stays 0.000, never -1.200)
    expect(state.financialTransactions[0].status).toBe("PENDING");
    expect(state.financialTransactions[0].availableAt ?? null).toBeNull();
    const afterConfirm = deriveWalletBalances(state.financialTransactions);
    expect(afterConfirm.availableBalance.toFixed(3)).toBe("0.000");

    // Retry createLedgerEntry with the same idempotencyKey -> must reuse existing row, not duplicate
    const retried = await createLedgerEntry(mockPrisma as never, {
      partnerId: "partner-1",
      orderId: "ord-1",
      type: "CONFIRMATION_FEE",
      amount: -1.2,
      status: "PENDING",
      idempotencyKey: "confirmation-fee:order:ord-1",
    });
    expect(retried.id).toBe(state.financialTransactions[0].id);
    expect(state.financialTransactions).toHaveLength(1);

    // Simulate order delivery -> createPartnerEarning credits grossPartnerEarning (4.400)
    // and aligns CONFIRMATION_FEE.availableAt to the same settlementDueAt
    const order = state.orders.get("ord-1")!;
    await createPartnerEarning(mockPrisma as never, order);
    expect(state.financialTransactions).toHaveLength(2);
    expect(state.financialTransactions[0].availableAt).toEqual(order.settlementDueAt);
    const afterDelivery = deriveWalletBalances(state.financialTransactions);
    expect(afterDelivery.availableBalance.toFixed(3)).toBe("0.000");
    expect(afterDelivery.pendingBalance.toFixed(3)).toBe("3.200");

    // Simulate settlement (PENDING -> AVAILABLE)
    for (const ft of state.financialTransactions) {
      ft.status = "AVAILABLE";
    }
    const balances = deriveWalletBalances(state.financialTransactions);
    expect(balances.availableBalance.toFixed(3)).toBe("3.200");
    expect(balances.totalEarned.toFixed(3)).toBe("3.200");
  });

  it("charges zero fee, restocks items, and keeps order out of Logistics on REFUSED / UNREACHABLE", async () => {
    seedOrder({
      confirmationStatus: "IN_PROGRESS",
      confirmationAgentId: "agent-1",
    });

    const refused = await markServiceOrderNegative(
      { orderId: "ord-1", outcome: "REFUSED", notes: "Client a annulé" },
      { id: "agent-1", role: "CONFIRMATION_AGENT" },
    );

    expect(refused.status).toBe("CANCELLED");
    expect(refused.confirmationStatus).toBe("REFUSED");
    expect(refused.confirmationFee.toFixed(3)).toBe("0.000");
    expect(state.financialTransactions).toHaveLength(0);
    expect(state.agentLedger).toHaveLength(0);
    expect(state.products.get("prod-1")?.stockQuantity).toBe(12);

    const toValidate = await getLaneOrders(getLane("TO_VALIDATE"));
    expect(toValidate.items).toHaveLength(0);
  });

  it("hands off confirmed PLATFORM_SERVICE order to Logistics TO_VALIDATE lane and notifies back-office", async () => {
    seedOrder();

    // Before confirmation: NOT visible in Logistics TO_VALIDATE
    const before = await getLaneOrders(getLane("TO_VALIDATE"));
    expect(before.items).toHaveLength(0);

    await claimConfirmationOrder({ orderId: "ord-1" }, { id: "agent-1", role: "CONFIRMATION_AGENT" });
    await confirmServiceOrder({ orderId: "ord-1" }, { id: "agent-1", role: "CONFIRMATION_AGENT" });

    // After confirmation: visible in Logistics TO_VALIDATE with back-office notification
    const after = await getLaneOrders(getLane("TO_VALIDATE"));
    expect(after.items).toHaveLength(1);
    expect(after.items[0].id).toBe("ord-1");
    expect(after.items[0].status).toBe("CONFIRMED");
    expect(after.items[0].finalSnapshot).not.toBeNull();
    expect(after.items[0].partnerConfirmedAt).not.toBeNull();
    expect(
      state.notifications.some(
        (n) => n.scope === "backoffice" && n.link === "/logistique",
      ),
    ).toBe(true);
  });

  it("computes historical agent earnings solely from ledger & payout records without SystemSetting dependency", async () => {
    seedOrder({
      confirmationStatus: "IN_PROGRESS",
      confirmationAgentId: "agent-1",
    });
    await confirmServiceOrder({ orderId: "ord-1" }, { id: "agent-1", role: "CONFIRMATION_AGENT" });

    const earnings = await getConfirmationAgentEarnings("agent-1");
    expect(earnings.grossPayable.toFixed(3)).toBe("1.000");
    expect(earnings.totalPaid.toFixed(3)).toBe("0.400");
    expect(earnings.remainingPayable.toFixed(3)).toBe("0.600");
    expect(earnings.ledgerRows).toHaveLength(1);
  });
});
