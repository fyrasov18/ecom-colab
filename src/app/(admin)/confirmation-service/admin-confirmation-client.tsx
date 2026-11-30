"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ConfirmationStatus, UserStatus } from "@prisma/client";
import {
  Coins,
  CreditCard,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  UserCheck,
  UserX,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  CONFIRMATION_STATUS_CLASSES,
  CONFIRMATION_STATUS_LABELS,
} from "@/modules/confirmation/constants";
import {
  createAgentAction,
  reassignOrderAction,
  recordAdjustmentAction,
  recordPayoutAction,
  toggleAgentStatusAction,
} from "./actions";

type AgentRow = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  status: UserStatus;
  createdAt: string;
  activeOrdersCount: number;
  confirmedOrdersCount: number;
  grossPayable: string;
  totalPaid: string;
  remainingPayable: string;
};

type OrderRow = {
  id: string;
  orderNumber: number;
  confirmationStatus: ConfirmationStatus;
  confirmationAgentId: string | null;
  createdAt: string;
  partnerName: string;
  customerName: string;
  customerPhone: string;
  agentName: string | null;
  callAttemptsCount: number;
};

export function AdminConfirmationClient({
  canManage,
  summary,
  agents,
  orders,
}: {
  canManage: boolean;
  summary: {
    byStatus: Record<string, number>;
    totalServiceFees: string;
    totalAgentEarnings: string;
    totalPlatformRevenue: string;
    totalPaidToAgents: string;
    totalRemainingToAgents: string;
  };
  agents: AgentRow[];
  orders: OrderRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  // Create agent modal
  const [createOpen, setCreateOpen] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // Payout modal
  const [payoutAgent, setPayoutAgent] = useState<AgentRow | null>(null);
  const [payoutAmount, setPayoutAmount] = useState("");
  const [payoutMethod, setPayoutMethod] = useState("Virement bancaire");
  const [payoutRef, setPayoutRef] = useState("");

  // Adjustment modal
  const [adjAgent, setAdjAgent] = useState<AgentRow | null>(null);
  const [adjAmount, setAdjAmount] = useState("");
  const [adjDesc, setAdjDesc] = useState("");

  // Reassign modal
  const [reassignOrder, setReassignOrder] = useState<OrderRow | null>(null);
  const [targetAgentId, setTargetAgentId] = useState("");

  const activeAgents = agents.filter((a) => a.status === "ACTIVE");
  const filteredOrders = orders.filter(
    (o) => statusFilter === "ALL" || o.confirmationStatus === statusFilter,
  );

  function run(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    startTransition(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(res.message ?? "Enregistré.");
        router.refresh();
      } else {
        toast.error(res.error ?? "Erreur.");
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* Financial Overview */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Frais service facturés (1.200 DT)</p>
              <p className="text-xl font-bold">{summary.totalServiceFees} DT</p>
            </div>
            <Coins className="h-7 w-7 text-blue-500/70" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Revenu net plateforme (0.200 DT)</p>
              <p className="text-xl font-bold text-emerald-600">{summary.totalPlatformRevenue} DT</p>
            </div>
            <TrendingUp className="h-7 w-7 text-emerald-500/70" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Gains confirmatrices (1.000 DT)</p>
              <p className="text-xl font-bold">{summary.totalAgentEarnings} DT</p>
            </div>
            <CreditCard className="h-7 w-7 text-violet-500/70" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Reste à payer agents</p>
              <p className="text-xl font-bold text-amber-600">{summary.totalRemainingToAgents} DT</p>
            </div>
            <Wallet className="h-7 w-7 text-amber-500/70" />
          </CardContent>
        </Card>
      </div>

      {/* Confirmation Agents */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Confirmatrices ({agents.length})</CardTitle>
          {canManage && (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              Nouvelle confirmatrice
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {agents.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aucune confirmatrice enregistrée.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nom</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead className="text-right">En cours</TableHead>
                    <TableHead className="text-right">Confirmées</TableHead>
                    <TableHead className="text-right">Gains bruts</TableHead>
                    <TableHead className="text-right">Payé</TableHead>
                    <TableHead className="text-right">Reste</TableHead>
                    {canManage && <TableHead className="text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {agents.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <div className="font-medium">
                          {a.firstName} {a.lastName}
                        </div>
                        <div className="text-xs text-muted-foreground">{a.email}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={a.status === "ACTIVE" ? "success" : "secondary"}>
                          {a.status === "ACTIVE" ? "Active" : "Désactivée"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{a.activeOrdersCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{a.confirmedOrdersCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{a.grossPayable} DT</TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-600">
                        {a.totalPaid} DT
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {a.remainingPayable} DT
                      </TableCell>
                      {canManage && (
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isPending || Number(a.remainingPayable) <= 0}
                              onClick={() => {
                                setPayoutAgent(a);
                                setPayoutAmount(a.remainingPayable);
                                setPayoutRef("");
                              }}
                            >
                              Payer
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={isPending}
                              onClick={() => {
                                setAdjAgent(a);
                                setAdjAmount("");
                                setAdjDesc("");
                              }}
                            >
                              <ShieldAlert className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant={a.status === "ACTIVE" ? "destructive" : "secondary"}
                              disabled={isPending}
                              onClick={() =>
                                run(() =>
                                  toggleAgentStatusAction({
                                    agentId: a.id,
                                    status: a.status === "ACTIVE" ? "DISABLED" : "ACTIVE",
                                  }),
                                )
                              }
                            >
                              {a.status === "ACTIVE" ? (
                                <UserX className="h-4 w-4" />
                              ) : (
                                <UserCheck className="h-4 w-4" />
                              )}
                            </Button>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Orders Table */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-base">
            Commandes du service de confirmation ({filteredOrders.length})
          </CardTitle>
          <NativeSelect
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-56"
          >
            <option value="ALL">Tous les statuts</option>
            <option value="PENDING_CONFIRMATION">En attente</option>
            <option value="IN_PROGRESS">En cours</option>
            <option value="CALLBACK_REQUESTED">Rappel demandé</option>
            <option value="CONFIRMED">Confirmées</option>
            <option value="REFUSED">Refusées</option>
            <option value="UNREACHABLE">Injoignables</option>
          </NativeSelect>
        </CardHeader>
        <CardContent>
          {filteredOrders.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aucune commande trouvée.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Partenaire</TableHead>
                    <TableHead>Client</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead>Confirmatrice</TableHead>
                    <TableHead className="text-right">Appels</TableHead>
                    {canManage && <TableHead className="text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredOrders.map((o) => {
                    const active =
                      o.confirmationStatus === "PENDING_CONFIRMATION" ||
                      o.confirmationStatus === "IN_PROGRESS" ||
                      o.confirmationStatus === "CALLBACK_REQUESTED";
                    return (
                      <TableRow key={o.id}>
                        <TableCell className="font-mono font-medium">#{o.orderNumber}</TableCell>
                        <TableCell>{o.partnerName}</TableCell>
                        <TableCell>
                          <div>{o.customerName}</div>
                          <div className="text-xs text-muted-foreground">{o.customerPhone}</div>
                        </TableCell>
                        <TableCell>
                          <Badge className={CONFIRMATION_STATUS_CLASSES[o.confirmationStatus]}>
                            {CONFIRMATION_STATUS_LABELS[o.confirmationStatus]}
                          </Badge>
                        </TableCell>
                        <TableCell>{o.agentName ?? "— Non assignée —"}</TableCell>
                        <TableCell className="text-right tabular-nums">{o.callAttemptsCount}</TableCell>
                        {canManage && (
                          <TableCell className="text-right">
                            {active && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setReassignOrder(o);
                                  setTargetAgentId(o.confirmationAgentId ?? "");
                                }}
                              >
                                <RefreshCw className="mr-1 h-3.5 w-3.5" />
                                Assigner
                              </Button>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create Agent Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Créer une confirmatrice</DialogTitle>
            <DialogDescription>
              Crée un compte avec le rôle CONFIRMATION_AGENT (accès strictement limité au module Confirmation).
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Prénom</Label>
                <Input value={firstName} onChange={(e) => setFirstName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Nom</Label>
                <Input value={lastName} onChange={(e) => setLastName(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>E-mail</Label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Mot de passe</Label>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Annuler
            </Button>
            <Button
              disabled={isPending}
              onClick={() => {
                setCreateOpen(false);
                run(() => createAgentAction({ firstName, lastName, email, password }));
              }}
            >
              Créer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Payout Dialog */}
      <Dialog open={!!payoutAgent} onOpenChange={(o) => !o && setPayoutAgent(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Payer {payoutAgent?.firstName} {payoutAgent?.lastName}
            </DialogTitle>
            <DialogDescription>
              Reste payable : {payoutAgent?.remainingPayable} DT
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Montant (DT)</Label>
              <Input
                type="number"
                step="0.001"
                value={payoutAmount}
                onChange={(e) => setPayoutAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Méthode de paiement</Label>
              <Input value={payoutMethod} onChange={(e) => setPayoutMethod(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Référence (optionnel)</Label>
              <Input value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayoutAgent(null)}>
              Annuler
            </Button>
            <Button
              disabled={isPending}
              onClick={() => {
                if (!payoutAgent) return;
                const a = payoutAgent;
                setPayoutAgent(null);
                run(() =>
                  recordPayoutAction({
                    agentId: a.id,
                    amount: Number(payoutAmount),
                    paymentMethod: payoutMethod,
                    reference: payoutRef,
                  }),
                );
              }}
            >
              Confirmer le paiement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Adjustment Dialog */}
      <Dialog open={!!adjAgent} onOpenChange={(o) => !o && setAdjAgent(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Ajustement grand livre — {adjAgent?.firstName} {adjAgent?.lastName}
            </DialogTitle>
            <DialogDescription>
              Saisissez un montant positif ou négatif (en DT) avec un motif obligatoire.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Montant (DT)</Label>
              <Input
                type="number"
                step="0.001"
                value={adjAmount}
                onChange={(e) => setAdjAmount(e.target.value)}
                placeholder="Ex: 1.000 ou -1.000"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Motif</Label>
              <Input value={adjDesc} onChange={(e) => setAdjDesc(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjAgent(null)}>
              Annuler
            </Button>
            <Button
              disabled={isPending}
              onClick={() => {
                if (!adjAgent) return;
                const a = adjAgent;
                setAdjAgent(null);
                run(() =>
                  recordAdjustmentAction({
                    agentId: a.id,
                    amount: Number(adjAmount),
                    description: adjDesc,
                  }),
                );
              }}
            >
              Appliquer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reassign Order Dialog */}
      <Dialog open={!!reassignOrder} onOpenChange={(o) => !o && setReassignOrder(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assigner commande #{reassignOrder?.orderNumber}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Confirmatrice</Label>
            <NativeSelect
              value={targetAgentId}
              onChange={(e) => setTargetAgentId(e.target.value)}
            >
              <option value="">— Remettre en file d&apos;attente —</option>
              {activeAgents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.firstName} {a.lastName}
                </option>
              ))}
            </NativeSelect>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReassignOrder(null)}>
              Annuler
            </Button>
            <Button
              disabled={isPending}
              onClick={() => {
                if (!reassignOrder) return;
                const o = reassignOrder;
                setReassignOrder(null);
                run(() => reassignOrderAction({ orderId: o.id, agentId: targetAgentId }));
              }}
            >
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
