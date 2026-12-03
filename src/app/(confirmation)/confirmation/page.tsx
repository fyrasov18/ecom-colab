import { requireSession } from "@/lib/rbac";
import { listConfirmationOrders } from "@/modules/confirmation/service";
import { ConfirmationBoard } from "./confirmation-board";

export const dynamic = "force-dynamic";

export default async function ConfirmationDashboardPage() {
  const user = await requireSession(["CONFIRMATION_AGENT"]);
  const orders = await listConfirmationOrders({
    onlyMineOrUnassignedForAgentId: user.id,
  });

  const serialized = orders.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    confirmationStatus: o.confirmationStatus,
    confirmationAgentId: o.confirmationAgentId,
    confirmationAssignedAt: o.confirmationAssignedAt?.toISOString() ?? null,
    confirmationCompletedAt: o.confirmationCompletedAt?.toISOString() ?? null,
    callbackScheduledAt: o.callbackScheduledAt?.toISOString() ?? null,
    confirmationNotes: o.confirmationNotes,
    confirmationAgentEarning: o.confirmationAgentEarning.toFixed(3),
    quantity: o.quantity,
    unitSellingPrice: o.unitSellingPrice.toString(),
    createdAt: o.createdAt.toISOString(),
    partner: o.partner,
    customer: o.customer,
    confirmationAgent: o.confirmationAgent,
    items: o.items.map((it) => ({
      id: it.id,
      productName: it.productName,
      quantity: it.quantity,
      unitPrice: it.unitPrice.toString(),
    })),
    callAttempts: o.callAttempts.map((c) => ({
      id: c.id,
      outcome: c.outcome,
      notes: c.notes,
      callbackAt: c.callbackAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      agentName: `${c.agent.firstName} ${c.agent.lastName}`,
    })),
  }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Service de Confirmation
        </h1>
        <p className="text-sm text-muted-foreground">
          Prenez en charge les commandes en attente, enregistrez vos appels et confirmez les expéditions.
        </p>
      </div>
      <ConfirmationBoard initialOrders={serialized} currentUserId={user.id} />
    </div>
  );
}
