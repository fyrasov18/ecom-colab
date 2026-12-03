import { Prisma, type PrismaClient } from "@prisma/client";
import type Decimal from "decimal.js";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { d, roundMoney } from "@/lib/money";
import { recordAudit } from "@/modules/audit/service";
import {
  SETTING_CATEGORIES,
  SETTING_DEFAULTS,
  SETTING_DESCRIPTIONS,
  SETTING_KEYS,
} from "@/modules/settings/defaults";

type Db = PrismaClient | Prisma.TransactionClient;

export class ConfirmationPricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfirmationPricingError";
  }
}

export type ConfirmationPricingConfig = {
  serviceFee: Decimal;
  agentEarning: Decimal;
  platformRevenue: Decimal;
  version: number;
};

const PRICING_KEYS = [
  SETTING_KEYS.CONFIRMATION_SERVICE_FEE,
  SETTING_KEYS.CONFIRMATION_AGENT_EARNING,
  SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE,
  SETTING_KEYS.CONFIRMATION_PRICING_VERSION,
] as const;

const moneyFieldSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(v), {
    message: "Montant invalide : maximum 3 décimales, non négatif.",
  });

export const confirmationPricingInputSchema = z
  .object({
    serviceFee: moneyFieldSchema,
    agentEarning: moneyFieldSchema,
    platformRevenue: moneyFieldSchema,
    reason: z
      .string()
      .trim()
      .min(5, "Un motif d'au moins 5 caractères est obligatoire.")
      .max(500),
  })
  .superRefine((val, ctx) => {
    const sf = roundMoney(d(val.serviceFee));
    const ae = roundMoney(d(val.agentEarning));
    const pr = roundMoney(d(val.platformRevenue));

    if (!sf.greaterThan(0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["serviceFee"],
        message: "Les frais du service doivent être strictement supérieurs à 0.000 DT.",
      });
    }
    if (sf.greaterThan(1000)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["serviceFee"],
        message: "Montant trop élevé (maximum 1000.000 DT).",
      });
    }
    if (!sf.equals(roundMoney(ae.plus(pr)))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["serviceFee"],
        message: `Incohérence financière : Frais (${sf.toFixed(3)}) ≠ Part confirmatrice (${ae.toFixed(3)}) + Revenu plateforme (${pr.toFixed(3)}).`,
      });
    }
  });

function parseStoredMoney(raw: unknown, key: string): Decimal {
  const s = typeof raw === "number" || typeof raw === "string" ? String(raw).trim() : "";
  if (!/^\d+(\.\d{1,3})?$/.test(s)) {
    throw new ConfirmationPricingError(
      `Configuration tarifaire invalide pour "${key}" : valeur corrompue.`,
    );
  }
  return roundMoney(d(s));
}

/**
 * Reads all confirmation pricing keys in one query so an order always captures
 * one coherent configuration version.
 *
 * - Fresh DB (0 rows): returns the initial approved defaults (1.200 / 1.000 / 0.200, v1).
 * - Partial or invalid configuration: fails safely with ConfirmationPricingError
 *   (never silently falling back to hardcoded values when config is corrupted).
 */
export async function getConfirmationPricing(
  db: Db = prisma,
): Promise<ConfirmationPricingConfig> {
  const rows = await db.systemSetting.findMany({
    where: { key: { in: [...PRICING_KEYS] } },
    select: { key: true, value: true },
  });

  if (rows.length === 0) {
    return {
      serviceFee: roundMoney(d(SETTING_DEFAULTS[SETTING_KEYS.CONFIRMATION_SERVICE_FEE])),
      agentEarning: roundMoney(d(SETTING_DEFAULTS[SETTING_KEYS.CONFIRMATION_AGENT_EARNING])),
      platformRevenue: roundMoney(
        d(SETTING_DEFAULTS[SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE]),
      ),
      version: Number(SETTING_DEFAULTS[SETTING_KEYS.CONFIRMATION_PRICING_VERSION]),
    };
  }

  const map = new Map(rows.map((r) => [r.key, r.value]));
  const hasFee = map.has(SETTING_KEYS.CONFIRMATION_SERVICE_FEE);
  const hasAgent = map.has(SETTING_KEYS.CONFIRMATION_AGENT_EARNING);
  const hasPlatform = map.has(SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE);

  if (!hasFee || !hasAgent || !hasPlatform) {
    throw new ConfirmationPricingError(
      "Configuration tarifaire de confirmation incomplète. Contactez un administrateur.",
    );
  }

  const serviceFee = parseStoredMoney(
    map.get(SETTING_KEYS.CONFIRMATION_SERVICE_FEE),
    SETTING_KEYS.CONFIRMATION_SERVICE_FEE,
  );
  const agentEarning = parseStoredMoney(
    map.get(SETTING_KEYS.CONFIRMATION_AGENT_EARNING),
    SETTING_KEYS.CONFIRMATION_AGENT_EARNING,
  );
  const platformRevenue = parseStoredMoney(
    map.get(SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE),
    SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE,
  );

  if (!serviceFee.greaterThan(0) || !serviceFee.equals(roundMoney(agentEarning.plus(platformRevenue)))) {
    throw new ConfirmationPricingError(
      "Configuration tarifaire de confirmation incohérente : service_fee ≠ agent_earning + platform_revenue.",
    );
  }

  const rawVersion = map.get(SETTING_KEYS.CONFIRMATION_PRICING_VERSION);
  const version =
    typeof rawVersion === "number" && Number.isInteger(rawVersion) && rawVersion >= 1
      ? rawVersion
      : 1;

  return { serviceFee, agentEarning, platformRevenue, version };
}

const MAX_PRICING_TX_ATTEMPTS = 3;

/**
 * Atomically updates all three confirmation pricing amounts + increments
 * `confirmation.pricing_version` inside a Serializable transaction with
 * row-level locking and bounded P2034 retry.
 */
export async function updateConfirmationPricing(
  actorId: string,
  rawInput: unknown,
): Promise<{ changed: boolean; config: ConfirmationPricingConfig }> {
  const parsed = confirmationPricingInputSchema.parse(rawInput);
  const nextServiceFee = roundMoney(d(parsed.serviceFee));
  const nextAgentEarning = roundMoney(d(parsed.agentEarning));
  const nextPlatformRevenue = roundMoney(d(parsed.platformRevenue));

  for (let attempt = 1; attempt <= MAX_PRICING_TX_ATTEMPTS; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          if (typeof tx.$executeRaw === "function") {
            await tx.$executeRaw`
              SELECT id FROM "SystemSetting"
              WHERE "key" IN (
                ${SETTING_KEYS.CONFIRMATION_SERVICE_FEE},
                ${SETTING_KEYS.CONFIRMATION_AGENT_EARNING},
                ${SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE},
                ${SETTING_KEYS.CONFIRMATION_PRICING_VERSION}
              )
              FOR UPDATE
            `;
          }

          const current = await getConfirmationPricing(tx);
          if (
            current.serviceFee.equals(nextServiceFee) &&
            current.agentEarning.equals(nextAgentEarning) &&
            current.platformRevenue.equals(nextPlatformRevenue)
          ) {
            return { changed: false, config: current };
          }

          const nextVersion = current.version + 1;
          const entries: { key: (typeof PRICING_KEYS)[number]; value: string | number }[] = [
            { key: SETTING_KEYS.CONFIRMATION_SERVICE_FEE, value: nextServiceFee.toFixed(3) },
            { key: SETTING_KEYS.CONFIRMATION_AGENT_EARNING, value: nextAgentEarning.toFixed(3) },
            {
              key: SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE,
              value: nextPlatformRevenue.toFixed(3),
            },
            { key: SETTING_KEYS.CONFIRMATION_PRICING_VERSION, value: nextVersion },
          ];

          for (const entry of entries) {
            await tx.systemSetting.upsert({
              where: { key: entry.key },
              create: {
                key: entry.key,
                value: entry.value as Prisma.InputJsonValue,
                category: SETTING_CATEGORIES[entry.key],
                description: SETTING_DESCRIPTIONS[entry.key],
                updatedById: actorId,
              },
              update: {
                value: entry.value as Prisma.InputJsonValue,
                updatedById: actorId,
              },
            });
          }

          await recordAudit(tx, {
            actorId,
            action: "CONFIRMATION_PRICING_UPDATED",
            entityType: "SystemSetting",
            entityId: "confirmation.pricing",
            before: {
              serviceFee: current.serviceFee.toFixed(3),
              agentEarning: current.agentEarning.toFixed(3),
              platformRevenue: current.platformRevenue.toFixed(3),
              version: current.version,
            },
            after: {
              serviceFee: nextServiceFee.toFixed(3),
              agentEarning: nextAgentEarning.toFixed(3),
              platformRevenue: nextPlatformRevenue.toFixed(3),
              version: nextVersion,
              reason: parsed.reason,
            },
          });

          return {
            changed: true,
            config: {
              serviceFee: nextServiceFee,
              agentEarning: nextAgentEarning,
              platformRevenue: nextPlatformRevenue,
              version: nextVersion,
            },
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 10000,
        },
      );
    } catch (err) {
      const isSerializationConflict =
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2034";
      if (isSerializationConflict && attempt < MAX_PRICING_TX_ATTEMPTS) {
        continue;
      }
      throw err;
    }
  }

  throw new ConfirmationPricingError(
    "Conflit de concurrence lors de la mise à jour tarifaire. Veuillez réessayer.",
  );
}

export async function getConfirmationPricingHistory(limit = 10) {
  const logs = await prisma.auditLog.findMany({
    where: { action: "CONFIRMATION_PRICING_UPDATED" },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      actor: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
    },
  });

  return logs.map((l) => ({
    id: l.id,
    createdAt: l.createdAt.toISOString(),
    actorName: l.actor ? `${l.actor.firstName} ${l.actor.lastName}` : "Admin",
    actorEmail: l.actor?.email ?? null,
    before: (l.before as Record<string, unknown> | null) ?? null,
    after: (l.after as Record<string, unknown> | null) ?? null,
  }));
}
