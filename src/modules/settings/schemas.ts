import { z } from "zod";
import { SETTING_KEYS } from "./defaults";
import { welcomeSettingsSchema, levelUpSettingsSchema } from "@/modules/announcements/schemas";
import { platformBrandingSchema, dashboardDesignSchema } from "@/modules/branding/schemas";
import { authPagesDesignSchema } from "@/modules/branding/auth-design-schemas";
import { deliveryPartnersConfigSchema } from "@/modules/branding/delivery-partners-schemas";

/** Fallback commission applied when no more specific rule exists. */
export type GlobalCommission = {
  commissionType: "PERCENTAGE" | "FIXED";
  commissionValue: number;
};

/**
 * Validation for every writable setting key. Deliberately free of Prisma
 * imports so the accepted values can be unit-tested without a database.
 */
const decimalMoneyStringSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(v), {
    message: "Montant invalide : maximum 3 décimales, non négatif.",
  });

export const SETTING_VALUE_SCHEMAS: Record<string, z.ZodTypeAny> = {
  [SETTING_KEYS.SETTLEMENT_PERIOD_HOURS]: z
    .number()
    .int("Doit être un entier")
    .min(1, "Minimum 1 heure")
    .max(720, "Maximum 720 heures (30 jours)"),
  [SETTING_KEYS.MIN_WITHDRAWAL_AMOUNT]: z
    .number()
    .positive("Doit être positif")
    .max(1_000_000),
  [SETTING_KEYS.MIN_ORDER_CONTRIBUTION]: z
    .number()
    .min(0, "La contribution minimale ne peut pas être négative")
    .max(10_000, "Montant trop élevé"),
  [SETTING_KEYS.RETURN_COST_RULE]: z.enum([
    "REVERSE_PENDING_EARNING",
    "REVERSE_PLUS_DELIVERY",
    "NO_COST",
  ]),
  [SETTING_KEYS.GLOBAL_COMMISSION]: z
    .object({
      commissionType: z.enum(["PERCENTAGE", "FIXED"]),
      commissionValue: z.number().positive("Doit être positif"),
    })
    .superRefine((value, ctx) => {
      // A percentage is capped at 100; a fixed amount is capped at a sane
      // ceiling so a typo can never wipe out a partner's earning model.
      const max = value.commissionType === "PERCENTAGE" ? 100 : 1_000_000;
      if (value.commissionValue > max) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            value.commissionType === "PERCENTAGE"
              ? "Un pourcentage ne peut pas dépasser 100 %"
              : "Montant trop élevé",
        });
      }
    }),
  [SETTING_KEYS.REFERRAL_LEVEL2_THRESHOLD]: z.number().int().min(1).max(1_000_000),
  [SETTING_KEYS.REFERRAL_LEVEL3_THRESHOLD]: z.number().int().min(1).max(1_000_000),
  [SETTING_KEYS.REFERRAL_LEVEL4_THRESHOLD]: z.number().int().min(1).max(1_000_000),
  [SETTING_KEYS.REFERRAL_LEVEL5_THRESHOLD]: z.number().int().min(1).max(1_000_000),
  [SETTING_KEYS.REFERRAL_REQUIRED_ORDERS_TO_QUALIFY]: z.number().int().min(1).max(100),
  [SETTING_KEYS.REFERRAL_LEVEL1_RATE]: z.number().min(0).max(1),
  [SETTING_KEYS.REFERRAL_LEVEL2_RATE]: z.number().min(0).max(1),
  [SETTING_KEYS.REFERRAL_LEVEL3_RATE]: z.number().min(0).max(1),
  [SETTING_KEYS.REFERRAL_LEVEL4_RATE]: z.number().min(0).max(1),
  [SETTING_KEYS.REFERRAL_LEVEL5_RATE]: z.number().min(0).max(1),
  [SETTING_KEYS.REFERRAL_AUTO_PROMOTION_ENABLED]: z.boolean(),
  [SETTING_KEYS.ANNOUNCEMENT_WELCOME_SETTINGS]: welcomeSettingsSchema,
  [SETTING_KEYS.ANNOUNCEMENT_LEVEL_UP_SETTINGS]: levelUpSettingsSchema,
  [SETTING_KEYS.ADMIN_PERMISSION_GRANTS]: z.record(z.string(), z.array(z.string())),
  [SETTING_KEYS.PLATFORM_BRANDING]: platformBrandingSchema,
  [SETTING_KEYS.DASHBOARD_DESIGN]: dashboardDesignSchema,
  [SETTING_KEYS.AUTH_DESIGN]: authPagesDesignSchema,
  [SETTING_KEYS.DELIVERY_PARTNERS]: deliveryPartnersConfigSchema,
  [SETTING_KEYS.CONFIRMATION_SERVICE_FEE]: decimalMoneyStringSchema,
  [SETTING_KEYS.CONFIRMATION_AGENT_EARNING]: decimalMoneyStringSchema,
  [SETTING_KEYS.CONFIRMATION_PLATFORM_REVENUE]: decimalMoneyStringSchema,
  [SETTING_KEYS.CONFIRMATION_PRICING_VERSION]: z.number().int().min(1),
};
