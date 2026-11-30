import { z } from "zod";

export const orderIdSchema = z.object({
  orderId: z.string().min(1, "Commande requise."),
});

export const recordCallAttemptSchema = z.object({
  orderId: z.string().min(1, "Commande requise."),
  outcome: z.enum([
    "NO_ANSWER",
    "BUSY",
    "WRONG_NUMBER",
    "CALLBACK_REQUESTED",
  ]),
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
  callbackAt: z.string().optional().or(z.literal("")),
});

export const confirmServiceOrderSchema = z.object({
  orderId: z.string().min(1, "Commande requise."),
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
});

export const negativeOutcomeSchema = z.object({
  orderId: z.string().min(1, "Commande requise."),
  outcome: z.enum(["REFUSED", "UNREACHABLE"]),
  notes: z.string().trim().min(3, "Un motif est obligatoire (min 3 caractères).").max(1000),
});

export const reassignOrderSchema = z.object({
  orderId: z.string().min(1, "Commande requise."),
  agentId: z.string().optional().or(z.literal("")),
});

export const createConfirmationAgentSchema = z.object({
  firstName: z.string().trim().min(2, "Prénom requis (min 2 caractères).").max(50),
  lastName: z.string().trim().min(2, "Nom requis (min 2 caractères).").max(50),
  email: z.string().trim().toLowerCase().email("Adresse e-mail invalide."),
  password: z
    .string()
    .min(8, "Mot de passe : minimum 8 caractères.")
    .regex(/[A-Z]/, "Au moins une lettre majuscule requise.")
    .regex(/[a-z]/, "Au moins une lettre minuscule requise.")
    .regex(/[0-9]/, "Au moins un chiffre requis."),
});

export const toggleAgentStatusSchema = z.object({
  agentId: z.string().min(1),
  status: z.enum(["ACTIVE", "DISABLED"]),
});

export const createAgentPayoutSchema = z.object({
  agentId: z.string().min(1, "Agent requis."),
  amount: z.coerce
    .number({ invalid_type_error: "Montant invalide." })
    .positive("Le montant doit être supérieur à 0."),
  paymentMethod: z.string().trim().min(2, "Mode de paiement requis.").max(80),
  reference: z.string().trim().max(120).optional().or(z.literal("")),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
});

export const createAgentAdjustmentSchema = z.object({
  agentId: z.string().min(1, "Agent requis."),
  amount: z.coerce
    .number({ invalid_type_error: "Montant invalide." })
    .refine((v) => v !== 0, "Le montant ne peut pas être égal à 0."),
  description: z.string().trim().min(3, "Motif requis.").max(500),
});
