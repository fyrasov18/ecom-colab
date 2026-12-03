"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Coins, History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { saveConfirmationPricingAction } from "./actions";

export type ConfirmationPricingHistoryRow = {
  id: string;
  createdAt: string;
  actorName: string;
  actorEmail: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

function parseMilliUnits(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) return null;
  const [intPart, fracPart = ""] = trimmed.split(".");
  return Number(intPart) * 1000 + Number(fracPart.padEnd(3, "0"));
}

export function ConfirmationPricingSection({
  initialConfig,
  history,
  canEdit,
}: {
  initialConfig: {
    serviceFee: string;
    agentEarning: string;
    platformRevenue: string;
    version: number;
  };
  history: ConfirmationPricingHistoryRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [serviceFee, setServiceFee] = useState(initialConfig.serviceFee);
  const [agentEarning, setAgentEarning] = useState(initialConfig.agentEarning);
  const [platformRevenue, setPlatformRevenue] = useState(initialConfig.platformRevenue);
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const feeMilli = parseMilliUnits(serviceFee);
  const agentMilli = parseMilliUnits(agentEarning);
  const platformMilli = parseMilliUnits(platformRevenue);

  const isFormatValid = feeMilli !== null && agentMilli !== null && platformMilli !== null;
  const isPositiveFee = feeMilli !== null && feeMilli > 0 && feeMilli <= 1_000_000;
  const splitMatches =
    isFormatValid && isPositiveFee && feeMilli === agentMilli + platformMilli;
  const hasReason = reason.trim().length >= 5;
  const isChanged =
    isFormatValid &&
    (feeMilli !== parseMilliUnits(initialConfig.serviceFee) ||
      agentMilli !== parseMilliUnits(initialConfig.agentEarning) ||
      platformMilli !== parseMilliUnits(initialConfig.platformRevenue));

  const canSubmit = canEdit && !isPending && splitMatches && hasReason && isChanged;
  const latestChange = history[0] ?? null;

  function handleConfirmSave() {
    setConfirmOpen(false);
    startTransition(async () => {
      const res = await saveConfirmationPricingAction({
        serviceFee: serviceFee.trim(),
        agentEarning: agentEarning.trim(),
        platformRevenue: platformRevenue.trim(),
        reason: reason.trim(),
      });
      if (res.ok) {
        toast.success(res.message ?? "Tarification mise à jour.");
        setReason("");
        router.refresh();
      } else {
        toast.error(res.error ?? "Impossible de mettre à jour la tarification.");
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Coins className="h-5 w-5 text-primary" />
            <CardTitle className="text-base">
              Tarification du Service de Confirmation
            </CardTitle>
          </div>
          <Badge variant="outline">Version v{initialConfig.version}</Badge>
        </div>
        <CardDescription>
          Configuration active appliquée uniquement aux nouvelles commandes créées après
          enregistrement. Les commandes existantes conservent leur snapshot d&apos;origine.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Active configuration summary */}
        <div className="rounded-lg border bg-muted/30 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Configuration active :</strong> Frais{" "}
              <span className="font-semibold tabular-nums">{initialConfig.serviceFee} DT</span> ={" "}
              Confirmatrice{" "}
              <span className="font-semibold tabular-nums">{initialConfig.agentEarning} DT</span> +{" "}
              Plateforme{" "}
              <span className="font-semibold tabular-nums">{initialConfig.platformRevenue} DT</span>
            </span>
            {latestChange && (
              <span className="text-muted-foreground">
                Dernière modification :{" "}
                {new Date(latestChange.createdAt).toLocaleString("fr-FR")} par{" "}
                <strong>{latestChange.actorName}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Editable fields */}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="conf-service-fee">Service Fee (DT)</Label>
            <Input
              id="conf-service-fee"
              type="text"
              inputMode="decimal"
              disabled={!canEdit || isPending}
              value={serviceFee}
              onChange={(e) => setServiceFee(e.target.value)}
              placeholder="1.200"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conf-agent-earning">Agent Earning (DT)</Label>
            <Input
              id="conf-agent-earning"
              type="text"
              inputMode="decimal"
              disabled={!canEdit || isPending}
              value={agentEarning}
              onChange={(e) => setAgentEarning(e.target.value)}
              placeholder="1.000"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conf-platform-rev">Platform Revenue (DT)</Label>
            <Input
              id="conf-platform-rev"
              type="text"
              inputMode="decimal"
              disabled={!canEdit || isPending}
              value={platformRevenue}
              onChange={(e) => setPlatformRevenue(e.target.value)}
              placeholder="0.200"
            />
          </div>
        </div>

        {/* Live split validation indicator */}
        <div
          className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
            splitMatches
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300"
              : "border-destructive/40 bg-destructive/10 text-destructive"
          }`}
        >
          {splitMatches ? (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Répartition valide : {((feeMilli ?? 0) / 1000).toFixed(3)} DT ={" "}
                {((agentMilli ?? 0) / 1000).toFixed(3)} DT +{" "}
                {((platformMilli ?? 0) / 1000).toFixed(3)} DT
              </span>
            </>
          ) : (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {!isFormatValid
                  ? "Format invalide : saisissez des montants non négatifs avec au maximum 3 décimales."
                  : !isPositiveFee
                    ? "Les frais du service doivent être strictement supérieurs à 0.000 DT."
                    : `Incohérence : Service Fee (${((feeMilli ?? 0) / 1000).toFixed(3)}) ≠ Agent Earning (${((agentMilli ?? 0) / 1000).toFixed(3)}) + Platform Revenue (${((platformMilli ?? 0) / 1000).toFixed(3)}).`}
              </span>
            </>
          )}
        </div>

        {canEdit && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="conf-pricing-reason">Motif de modification (obligatoire, min. 5 car.)</Label>
              <Input
                id="conf-pricing-reason"
                value={reason}
                disabled={isPending}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex: Ajustement tarifaire T4 approuvé par la direction"
              />
            </div>
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={() => setConfirmOpen(true)}
            >
              Enregistrer la tarification
            </Button>
          </div>
        )}

        {/* Change history */}
        {history.length > 0 && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <History className="h-3.5 w-3.5" />
              <span>Historique des modifications tarifaires</span>
            </div>
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Admin</TableHead>
                    <TableHead>Avant</TableHead>
                    <TableHead>Après</TableHead>
                    <TableHead>Motif</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.map((h) => (
                    <TableRow key={h.id}>
                      <TableCell className="whitespace-nowrap text-xs">
                        {new Date(h.createdAt).toLocaleString("fr-FR")}
                      </TableCell>
                      <TableCell className="text-xs font-medium">{h.actorName}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums">
                        {String(h.before?.serviceFee ?? "—")} /{" "}
                        {String(h.before?.agentEarning ?? "—")} /{" "}
                        {String(h.before?.platformRevenue ?? "—")} DT
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs font-semibold tabular-nums">
                        {String(h.after?.serviceFee ?? "—")} /{" "}
                        {String(h.after?.agentEarning ?? "—")} /{" "}
                        {String(h.after?.platformRevenue ?? "—")} DT (v
                        {String(h.after?.version ?? "?")})
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                        {String(h.after?.reason ?? "—")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {/* Confirmation Dialog */}
        <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Confirmer la nouvelle tarification</DialogTitle>
              <DialogDescription>
                Cette modification s&apos;appliquera uniquement aux nouvelles commandes créées à
                partir de maintenant. Les commandes existantes conserveront leur snapshot.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm tabular-nums">
              <div>
                Service Fee : <strong>{((feeMilli ?? 0) / 1000).toFixed(3)} DT</strong>
              </div>
              <div>
                Agent Earning : <strong>{((agentMilli ?? 0) / 1000).toFixed(3)} DT</strong>
              </div>
              <div>
                Platform Revenue : <strong>{((platformMilli ?? 0) / 1000).toFixed(3)} DT</strong>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmOpen(false)}>
                Annuler
              </Button>
              <Button disabled={isPending} onClick={handleConfirmSave}>
                Confirmer et enregistrer
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
