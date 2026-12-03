"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { CallAttemptOutcome, ConfirmationStatus } from "@prisma/client";
import {
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  MapPin,
  Package,
  Phone,
  PhoneCall,
  PhoneOff,
  Play,
  Search,
  UserCheck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
  CALL_OUTCOME_LABELS,
  CONFIRMATION_STATUS_CLASSES,
  CONFIRMATION_STATUS_LABELS,
} from "@/modules/confirmation/constants";
import { cn } from "@/lib/utils";
import {
  claimOrderAction,
  confirmOrderAction,
  negativeOutcomeAction,
  recordCallAction,
  startProcessingAction,
} from "./actions";

export type ConfirmationOrderRow = {
  id: string;
  orderNumber: number;
  confirmationStatus: ConfirmationStatus;
  confirmationAgentId: string | null;
  confirmationAssignedAt: string | null;
  confirmationCompletedAt: string | null;
  callbackScheduledAt: string | null;
  confirmationNotes: string | null;
  confirmationAgentEarning: string;
  quantity: number;
  unitSellingPrice: string;
  createdAt: string;
  partner: { id: string; displayName: string; code: string };
  customer: {
    fullName: string;
    phone: string;
    governorate: string;
    city: string;
    address: string;
  };
  confirmationAgent: { id: string; firstName: string; lastName: string } | null;
  items: { id: string; productName: string; quantity: number; unitPrice: string }[];
  callAttempts: {
    id: string;
    outcome: CallAttemptOutcome;
    notes: string | null;
    callbackAt: string | null;
    createdAt: string;
    agentName: string;
  }[];
};

const SECTIONS: { key: ConfirmationStatus; label: string }[] = [
  { key: "PENDING_CONFIRMATION", label: "Nouvelles" },
  { key: "IN_PROGRESS", label: "En cours" },
  { key: "CALLBACK_REQUESTED", label: "Rappels" },
  { key: "CONFIRMED", label: "Confirmées" },
  { key: "REFUSED", label: "Refusées" },
  { key: "UNREACHABLE", label: "Injoignables" },
];

export function ConfirmationBoard({
  initialOrders,
  currentUserId,
}: {
  initialOrders: ConfirmationOrderRow[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeSection, setActiveSection] = useState<ConfirmationStatus>("PENDING_CONFIRMATION");
  const [search, setSearch] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<ConfirmationOrderRow | null>(null);

  // Dialog states
  const [callDialogOrder, setCallDialogOrder] = useState<ConfirmationOrderRow | null>(null);
  const [callOutcome, setCallOutcome] = useState<
    "NO_ANSWER" | "BUSY" | "WRONG_NUMBER" | "CALLBACK_REQUESTED"
  >("NO_ANSWER");
  const [callNotes, setCallNotes] = useState("");
  const [callbackAt, setCallbackAt] = useState("");

  const [confirmDialogOrder, setConfirmDialogOrder] = useState<ConfirmationOrderRow | null>(null);
  const [confirmNotes, setConfirmNotes] = useState("");

  const [negativeDialog, setNegativeDialog] = useState<{
    order: ConfirmationOrderRow;
    outcome: "REFUSED" | "UNREACHABLE";
  } | null>(null);
  const [negativeNotes, setNegativeNotes] = useState("");

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of SECTIONS) map[s.key] = 0;
    for (const o of initialOrders) {
      map[o.confirmationStatus] = (map[o.confirmationStatus] ?? 0) + 1;
    }
    return map;
  }, [initialOrders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return initialOrders.filter((o) => {
      if (o.confirmationStatus !== activeSection) return false;
      if (!q) return true;
      return (
        String(o.orderNumber).includes(q) ||
        o.customer.fullName.toLowerCase().includes(q) ||
        o.customer.phone.toLowerCase().includes(q) ||
        o.customer.city.toLowerCase().includes(q) ||
        o.customer.governorate.toLowerCase().includes(q) ||
        o.partner.displayName.toLowerCase().includes(q) ||
        o.partner.code.toLowerCase().includes(q)
      );
    });
  }, [initialOrders, activeSection, search]);

  function runAction(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    startTransition(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(res.message ?? "Action effectuée.");
        router.refresh();
      } else {
        toast.error(res.error ?? "Une erreur est survenue.");
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* Section Tabs (mobile-scrollable) */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {SECTIONS.map((sec) => {
          const active = activeSection === sec.key;
          return (
            <button
              key={sec.key}
              type="button"
              onClick={() => setActiveSection(sec.key)}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-foreground hover:bg-muted",
              )}
            >
              <span>{sec.label}</span>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                  active ? "bg-primary-foreground/20 text-primary-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                {counts[sec.key] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher par # commande, nom client, téléphone, ville ou partenaire..."
          className="pl-9"
        />
      </div>

      {/* Orders List */}
      {filtered.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Aucune commande dans cette section.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((order) => {
            const isMine = order.confirmationAgentId === currentUserId;
            const isUnassigned = !order.confirmationAgentId;
            const isActive =
              order.confirmationStatus === "PENDING_CONFIRMATION" ||
              order.confirmationStatus === "IN_PROGRESS" ||
              order.confirmationStatus === "CALLBACK_REQUESTED";

            return (
              <Card key={order.id} className="flex flex-col justify-between">
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base">
                        <span className="font-mono">#{order.orderNumber}</span>
                        <Badge className={CONFIRMATION_STATUS_CLASSES[order.confirmationStatus]}>
                          {CONFIRMATION_STATUS_LABELS[order.confirmationStatus]}
                        </Badge>
                      </CardTitle>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Partenaire : <strong>{order.partner.displayName}</strong> ({order.partner.code}) •{" "}
                        {new Date(order.createdAt).toLocaleString("fr-FR")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedOrder(order)}
                    >
                      <Eye className="mr-1 h-4 w-4" />
                      Détails
                    </Button>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3 text-sm">
                  <div className="rounded-lg bg-muted/40 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{order.customer.fullName}</span>
                      <a
                        href={`tel:${order.customer.phone}`}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20"
                      >
                        <Phone className="h-3.5 w-3.5" />
                        {order.customer.phone}
                      </a>
                    </div>
                    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        {order.customer.address}, {order.customer.city} ({order.customer.governorate})
                      </span>
                    </p>
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Package className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {order.items.map((i) => `${i.productName} × ${i.quantity}`).join(", ")} —{" "}
                        <strong>{Number(order.unitSellingPrice).toFixed(3)} DT</strong>
                      </span>
                    </p>
                  </div>

                  {order.confirmationAgent && (
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <UserCheck className="h-3.5 w-3.5" />
                      Assignée à :{" "}
                      <strong>
                        {order.confirmationAgent.firstName} {order.confirmationAgent.lastName}
                      </strong>
                    </p>
                  )}

                  {order.callbackScheduledAt && (
                    <p className="flex items-center gap-1.5 text-xs font-medium text-purple-700">
                      <Clock className="h-3.5 w-3.5" />
                      Rappel prévu : {new Date(order.callbackScheduledAt).toLocaleString("fr-FR")}
                    </p>
                  )}

                  {order.callAttempts.length > 0 && (
                    <div className="rounded-md border p-2 text-xs">
                      <p className="font-medium text-muted-foreground">
                        Dernier appel ({order.callAttempts.length}) :{" "}
                        <span className="text-foreground">
                          {CALL_OUTCOME_LABELS[order.callAttempts[0].outcome]}
                        </span>
                      </p>
                      {order.callAttempts[0].notes && (
                        <p className="mt-0.5 text-muted-foreground">{order.callAttempts[0].notes}</p>
                      )}
                    </div>
                  )}

                  {/* Actions */}
                  {isActive && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {isUnassigned && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={isPending}
                          onClick={() => runAction(() => claimOrderAction(order.id))}
                        >
                          {isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                          Prendre en charge
                        </Button>
                      )}

                      {isMine && order.confirmationStatus === "CALLBACK_REQUESTED" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => runAction(() => startProcessingAction(order.id))}
                        >
                          <Play className="mr-1.5 h-3.5 w-3.5" />
                          Reprendre
                        </Button>
                      )}

                      {isMine && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isPending}
                            onClick={() => {
                              setCallDialogOrder(order);
                              setCallOutcome("NO_ANSWER");
                              setCallNotes("");
                              setCallbackAt("");
                            }}
                          >
                            <PhoneCall className="mr-1.5 h-3.5 w-3.5" />
                            Appel / Rappel
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            className="bg-emerald-600 text-white hover:bg-emerald-700"
                            disabled={isPending}
                            onClick={() => {
                              setConfirmDialogOrder(order);
                              setConfirmNotes("");
                            }}
                          >
                            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                            Confirmer
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={isPending}
                            onClick={() => {
                              setNegativeDialog({ order, outcome: "REFUSED" });
                              setNegativeNotes("");
                            }}
                          >
                            <XCircle className="mr-1.5 h-3.5 w-3.5" />
                            Refuser
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={isPending}
                            onClick={() => {
                              setNegativeDialog({ order, outcome: "UNREACHABLE" });
                              setNegativeNotes("");
                            }}
                          >
                            <PhoneOff className="mr-1.5 h-3.5 w-3.5" />
                            Injoignable
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Call Attempt / Callback Dialog */}
      <Dialog open={!!callDialogOrder} onOpenChange={(o) => !o && setCallDialogOrder(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Enregistrer une tentative d&apos;appel — #{callDialogOrder?.orderNumber}
            </DialogTitle>
            <DialogDescription>
              Journalisez le résultat de l&apos;appel ou programmez un rappel client.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Résultat de l&apos;appel</Label>
              <NativeSelect
                value={callOutcome}
                onChange={(e) => setCallOutcome(e.target.value as typeof callOutcome)}
              >
                <option value="NO_ANSWER">Pas de réponse</option>
                <option value="BUSY">Ligne occupée</option>
                <option value="WRONG_NUMBER">Numéro erroné</option>
                <option value="CALLBACK_REQUESTED">Rappel demandé</option>
              </NativeSelect>
            </div>
            {callOutcome === "CALLBACK_REQUESTED" && (
              <div className="space-y-2">
                <Label>Date et heure de rappel souhaitées</Label>
                <Input
                  type="datetime-local"
                  value={callbackAt}
                  onChange={(e) => setCallbackAt(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-2">
              <Label>Notes (optionnel)</Label>
              <Textarea
                rows={3}
                value={callNotes}
                onChange={(e) => setCallNotes(e.target.value)}
                placeholder="Ex: Client occupé, souhaite être rappelé à 17h..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCallDialogOrder(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={isPending}
              onClick={() => {
                if (!callDialogOrder) return;
                const target = callDialogOrder;
                setCallDialogOrder(null);
                runAction(() =>
                  recordCallAction({
                    orderId: target.id,
                    outcome: callOutcome,
                    notes: callNotes,
                    callbackAt,
                  }),
                );
              }}
            >
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Order Dialog */}
      <Dialog open={!!confirmDialogOrder} onOpenChange={(o) => !o && setConfirmDialogOrder(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirmer la commande #{confirmDialogOrder?.orderNumber}</DialogTitle>
            <DialogDescription>
              La commande sera immédiatement transmise à la logistique. Votre gain de {confirmDialogOrder?.confirmationAgentEarning ?? "0.000"} DT sera crédité.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Note de confirmation (optionnel)</Label>
            <Textarea
              rows={2}
              value={confirmNotes}
              onChange={(e) => setConfirmNotes(e.target.value)}
              placeholder="Client a confirmé l'adresse et le montant..."
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmDialogOrder(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              className="bg-emerald-600 text-white hover:bg-emerald-700"
              disabled={isPending}
              onClick={() => {
                if (!confirmDialogOrder) return;
                const target = confirmDialogOrder;
                setConfirmDialogOrder(null);
                runAction(() => confirmOrderAction({ orderId: target.id, notes: confirmNotes }));
              }}
            >
              Confirmer la commande
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Refuse / Unreachable Dialog */}
      <Dialog open={!!negativeDialog} onOpenChange={(o) => !o && setNegativeDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {negativeDialog?.outcome === "REFUSED" ? "Refuser" : "Marquer injoignable"} — #
              {negativeDialog?.order.orderNumber}
            </DialogTitle>
            <DialogDescription>
              Cette commande n&apos;entrera pas en logistique et aucun frais ne sera facturé au partenaire.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Motif obligatoire *</Label>
            <Textarea
              rows={3}
              value={negativeNotes}
              onChange={(e) => setNegativeNotes(e.target.value)}
              placeholder="Précisez la raison..."
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setNegativeDialog(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isPending || negativeNotes.trim().length < 3}
              onClick={() => {
                if (!negativeDialog) return;
                const target = negativeDialog;
                setNegativeDialog(null);
                runAction(() =>
                  negativeOutcomeAction({
                    orderId: target.order.id,
                    outcome: target.outcome,
                    notes: negativeNotes,
                  }),
                );
              }}
            >
              Valider
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Order Details Dialog */}
      <Dialog open={!!selectedOrder} onOpenChange={(o) => !o && setSelectedOrder(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Détails commande #{selectedOrder?.orderNumber}</DialogTitle>
            <DialogDescription>
              Partenaire : {selectedOrder?.partner.displayName} ({selectedOrder?.partner.code})
            </DialogDescription>
          </DialogHeader>
          {selectedOrder && (
            <div className="space-y-4 text-sm">
              <div className="rounded-lg border p-3 space-y-1">
                <p className="font-semibold">Client</p>
                <p>{selectedOrder.customer.fullName}</p>
                <p className="text-muted-foreground">{selectedOrder.customer.phone}</p>
                <p className="text-muted-foreground">
                  {selectedOrder.customer.address}, {selectedOrder.customer.city},{" "}
                  {selectedOrder.customer.governorate}
                </p>
              </div>
              <div className="rounded-lg border p-3 space-y-1">
                <p className="font-semibold">Produits</p>
                {selectedOrder.items.map((it) => (
                  <p key={it.id}>
                    {it.productName} × {it.quantity} ({Number(it.unitPrice).toFixed(3)} DT)
                  </p>
                ))}
              </div>
              <div className="rounded-lg border p-3 space-y-2">
                <p className="font-semibold">
                  Historique des appels ({selectedOrder.callAttempts.length})
                </p>
                {selectedOrder.callAttempts.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Aucun appel enregistré.</p>
                ) : (
                  <ul className="space-y-2">
                    {selectedOrder.callAttempts.map((c) => (
                      <li key={c.id} className="border-b pb-2 last:border-b-0 last:pb-0 text-xs">
                        <div className="flex justify-between font-medium">
                          <span>{CALL_OUTCOME_LABELS[c.outcome]}</span>
                          <span className="text-muted-foreground">
                            {new Date(c.createdAt).toLocaleString("fr-FR")}
                          </span>
                        </div>
                        <p className="text-muted-foreground">Agent : {c.agentName}</p>
                        {c.notes && <p className="mt-0.5">{c.notes}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
