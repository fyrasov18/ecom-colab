"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/rbac";
import {
  claimConfirmationOrder,
  confirmServiceOrder,
  ConfirmationError,
  markServiceOrderNegative,
  recordCallAttempt,
  startProcessingOrder,
} from "@/modules/confirmation/service";

export type ConfirmationActionResult = {
  ok: boolean;
  error?: string;
  message?: string;
};

function handleActionError(e: unknown, fallback: string): ConfirmationActionResult {
  if (e instanceof ConfirmationError) return { ok: false, error: e.message };
  if (e && typeof e === "object" && "issues" in e) {
    const z = e as { issues: { message: string }[] };
    return { ok: false, error: z.issues[0]?.message ?? "Données invalides." };
  }
  return { ok: false, error: fallback };
}

function revalidateConfirmationPaths() {
  revalidatePath("/confirmation");
  revalidatePath("/confirmation/gains");
  revalidatePath("/confirmation-service");
  revalidatePath("/logistique");
  revalidatePath("/commandes");
  revalidatePath("/mes-commandes");
}

export async function claimOrderAction(orderId: string): Promise<ConfirmationActionResult> {
  const user = await requireSession(["CONFIRMATION_AGENT", "ADMIN", "SUPER_ADMIN"]);
  try {
    await claimConfirmationOrder({ orderId }, { id: user.id, role: user.role });
    revalidateConfirmationPaths();
    return { ok: true, message: "Commande prise en charge." };
  } catch (e) {
    return handleActionError(e, "Impossible de prendre en charge cette commande.");
  }
}

export async function startProcessingAction(orderId: string): Promise<ConfirmationActionResult> {
  const user = await requireSession(["CONFIRMATION_AGENT", "ADMIN", "SUPER_ADMIN"]);
  try {
    await startProcessingOrder({ orderId }, { id: user.id, role: user.role });
    revalidateConfirmationPaths();
    return { ok: true, message: "Traitement démarré." };
  } catch (e) {
    return handleActionError(e, "Impossible de démarrer le traitement.");
  }
}

export async function recordCallAction(input: {
  orderId: string;
  outcome: "NO_ANSWER" | "BUSY" | "WRONG_NUMBER" | "CALLBACK_REQUESTED";
  notes?: string;
  callbackAt?: string;
}): Promise<ConfirmationActionResult> {
  const user = await requireSession(["CONFIRMATION_AGENT", "ADMIN", "SUPER_ADMIN"]);
  try {
    await recordCallAttempt(input, { id: user.id, role: user.role });
    revalidateConfirmationPaths();
    return { ok: true, message: "Tentative d'appel enregistrée." };
  } catch (e) {
    return handleActionError(e, "Impossible d'enregistrer la tentative d'appel.");
  }
}

export async function confirmOrderAction(input: {
  orderId: string;
  notes?: string;
}): Promise<ConfirmationActionResult> {
  const user = await requireSession(["CONFIRMATION_AGENT", "ADMIN", "SUPER_ADMIN"]);
  try {
    await confirmServiceOrder(input, { id: user.id, role: user.role });
    revalidateConfirmationPaths();
    return {
      ok: true,
      message: "Commande confirmée et transmise à la logistique.",
    };
  } catch (e) {
    return handleActionError(e, "Impossible de confirmer la commande.");
  }
}

export async function negativeOutcomeAction(input: {
  orderId: string;
  outcome: "REFUSED" | "UNREACHABLE";
  notes: string;
}): Promise<ConfirmationActionResult> {
  const user = await requireSession(["CONFIRMATION_AGENT", "ADMIN", "SUPER_ADMIN"]);
  try {
    await markServiceOrderNegative(input, { id: user.id, role: user.role });
    revalidateConfirmationPaths();
    return {
      ok: true,
      message:
        input.outcome === "REFUSED"
          ? "Commande marquée comme refusée."
          : "Commande marquée comme injoignable.",
    };
  } catch (e) {
    return handleActionError(e, "Impossible de mettre à jour le statut.");
  }
}
