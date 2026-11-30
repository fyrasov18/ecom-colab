import { hasPermission, PERMISSIONS, requirePermission } from "@/lib/permissions";
import {
  getConfirmationServiceSummary,
  listConfirmationAgents,
} from "@/modules/confirmation/admin-service";
import { listConfirmationOrders } from "@/modules/confirmation/service";
import { AdminConfirmationClient } from "./admin-confirmation-client";

export const dynamic = "force-dynamic";

export default async function AdminConfirmationServicePage() {
  const user = await requirePermission(PERMISSIONS.VIEW_CONFIRMATION_SERVICE);
  const canManage = await hasPermission(user, PERMISSIONS.MANAGE_CONFIRMATION_SERVICE);

  const [summary, agents, orders] = await Promise.all([
    getConfirmationServiceSummary(),
    listConfirmationAgents(),
    listConfirmationOrders({ section: "ALL" }),
  ]);

  const serializedOrders = orders.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    confirmationStatus: o.confirmationStatus,
    confirmationAgentId: o.confirmationAgentId,
    createdAt: o.createdAt.toISOString(),
    partnerName: `${o.partner.displayName} (${o.partner.code})`,
    customerName: o.customer.fullName,
    customerPhone: o.customer.phone,
    agentName: o.confirmationAgent
      ? `${o.confirmationAgent.firstName} ${o.confirmationAgent.lastName}`
      : null,
    callAttemptsCount: o.callAttempts.length,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Service de Confirmation — Administration
        </h1>
        <p className="text-sm text-muted-foreground">
          Gestion des confirmatrices, assignation des commandes, suivi des revenus et paiements.
        </p>
      </div>
      <AdminConfirmationClient
        canManage={canManage}
        summary={summary}
        agents={agents}
        orders={serializedOrders}
      />
    </div>
  );
}
