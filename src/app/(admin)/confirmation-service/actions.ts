"use server";

import { revalidatePath } from "next/cache";
import { PERMISSIONS, requirePermission } from "@/lib/permissions";
import { ConfirmationError } from "@/modules/confirmation/service";
import {
  createConfirmationAgent,
  recordConfirmationAgentAdjustment,
  recordConfirmationAgentPayout,
  reassignConfirmationOrder,
  toggleConfirmationAgentStatus,
} from "@/modules/confirmation/admin-service";
import { updateConfirmationLiabilityDecision } from "@/modules/confirmation/liability-service";

export type AdminConfirmationResult = {
  ok: boolean;
  error?: string;
  message?: string;
};

function handleErr(e: unknown, fallback: string): AdminConfirmationResult {
  if (e instanceof ConfirmationError) return { ok: false, error: e.message };
  if (e && typeof e === "object" && "issues" in e) {
    const z = e as { issues: { message: string }[] };
    return { ok: false, error: z.issues[0]?.message ?? "Données invalides." };
  }
  if (e instanceof Error) return { ok: false, error: e.message };
  return { ok: false, error: fallback };
}

function revalidateAll() {
  revalidatePath("/confirmation-service");
  revalidatePath("/confirmation");
  revalidatePath("/confirmation/gains");
  revalidatePath("/portefeuille");
  revalidatePath("/mes-commandes");
}

export async function createAgentAction(input: {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
}): Promise<AdminConfirmationResult> {
  const user = await requirePermission(PERMISSIONS.MANAGE_CONFIRMATION_SERVICE);
  try {
    await createConfirmationAgent(user.id, input);
    revalidateAll();
    return { ok: true, message: "Compte confirmatrice créé." };
  } catch (e) {
    return handleErr(e, "Impossible de créer le compte.");
  }
}

export async function toggleAgentStatusAction(input: {
  agentId: string;
  status: "ACTIVE" | "DISABLED";
}): Promise<AdminConfirmationResult> {
  const user = await requirePermission(PERMISSIONS.MANAGE_CONFIRMATION_SERVICE);
  try {
    const res = await toggleConfirmationAgentStatus(user.id, input);
    revalidateAll();
    return {
      ok: true,
      message:
        input.status === "DISABLED"
          ? `Confirmatrice désactivée (${res.releasedCount} commande(s) remise(s) en file).`
          : "Confirmatrice réactivée.",
    };
  } catch (e) {
    return handleErr(e, "Impossible de modifier le statut.");
  }
}

export async function reassignOrderAction(input: {
  orderId: string;
  agentId: string;
}): Promise<AdminConfirmationResult> {
  const user = await requirePermission(PERMISSIONS.MANAGE_CONFIRMATION_SERVICE);
  try {
    await reassignConfirmationOrder(user.id, input);
    revalidateAll();
    return { ok: true, message: "Assignation mise à jour." };
  } catch (e) {
    return handleErr(e, "Impossible de réassigner la commande.");
  }
}

export async function recordPayoutAction(input: {
  agentId: string;
  amount: number;
  paymentMethod: string;
  reference?: string;
  notes?: string;
}): Promise<AdminConfirmationResult> {
  const user = await requirePermission(PERMISSIONS.MANAGE_CONFIRMATION_SERVICE);
  try {
    await recordConfirmationAgentPayout(user.id, input);
    revalidateAll();
    return { ok: true, message: "Paiement enregistré." };
  } catch (e) {
    return handleErr(e, "Impossible d'enregistrer le paiement.");
  }
}

export async function recordAdjustmentAction(input: {
  agentId: string;
  amount: number;
  description: string;
}): Promise<AdminConfirmationResult> {
  const user = await requirePermission(PERMISSIONS.MANAGE_CONFIRMATION_SERVICE);
  try {
    await recordConfirmationAgentAdjustment(user.id, input);
    revalidateAll();
    return { ok: true, message: "Ajustement enregistré." };
  } catch (e) {
    return handleErr(e, "Impossible d'enregistrer l'ajustement.");
  }
}

export async function updateLiabilityDecisionAction(input: {
  orderId: string;
  decision:
    | "PARTNER_FAULT"
    | "CUSTOMER_REFUSAL"
    | "AGENT_ERROR"
    | "LOGISTICS_FAILURE"
    | "PLATFORM_ERROR"
    | "UNDETERMINED";
  reason: string;
}): Promise<AdminConfirmationResult> {
  const user = await requirePermission(PERMISSIONS.MANAGE_CONFIRMATION_SERVICE);
  try {
    await updateConfirmationLiabilityDecision(user.id, input);
    revalidateAll();
    return { ok: true, message: "Décision de responsabilité mise à jour." };
  } catch (e) {
    return handleErr(e, "Impossible de mettre à jour la responsabilité.");
  }
}
