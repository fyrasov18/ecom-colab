import { requireSession } from "@/lib/rbac";
import { getConfirmationAgentEarnings } from "@/modules/confirmation/service";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CheckCircle2, Coins, CreditCard, Wallet } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function ConfirmationGainsPage() {
  const user = await requireSession(["CONFIRMATION_AGENT"]);
  const earnings = await getConfirmationAgentEarnings(user.id);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Mes gains de confirmation</h1>
        <p className="text-sm text-muted-foreground">
          Suivi réel basé sur le grand livre : {earnings.earningPerOrder.toFixed(3)} DT par commande confirmée.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Commandes confirmées</p>
              <p className="text-2xl font-bold">{earnings.confirmedOrdersCount}</p>
            </div>
            <CheckCircle2 className="h-8 w-8 text-emerald-500/70" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Gains bruts payables</p>
              <p className="text-2xl font-bold">{earnings.grossPayable.toFixed(3)} DT</p>
            </div>
            <Coins className="h-8 w-8 text-blue-500/70" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Déjà payé</p>
              <p className="text-2xl font-bold text-emerald-600">{earnings.totalPaid.toFixed(3)} DT</p>
            </div>
            <CreditCard className="h-8 w-8 text-emerald-500/70" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Reste à payer</p>
              <p className="text-2xl font-bold text-amber-600">{earnings.remainingPayable.toFixed(3)} DT</p>
            </div>
            <Wallet className="h-8 w-8 text-amber-500/70" />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Historique des écritures ({earnings.ledgerRows.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {earnings.ledgerRows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aucune écriture de confirmation enregistrée pour le moment.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Commande</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead className="text-right">Montant</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {earnings.ledgerRows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {row.createdAt.toLocaleString("fr-FR")}
                      </TableCell>
                      <TableCell>
                        <Badge variant={row.type === "CONFIRMATION_EARNING" ? "success" : "info"}>
                          {row.type === "CONFIRMATION_EARNING" ? "Confirmation" : "Ajustement"}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {row.order ? `#${row.order.orderNumber}` : "—"}
                      </TableCell>
                      <TableCell className="text-sm">{row.description ?? "—"}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {Number(row.amount).toFixed(3)} DT
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Paiements reçus ({earnings.payouts.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {earnings.payouts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aucun paiement effectué pour le moment.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Méthode</TableHead>
                    <TableHead>Référence</TableHead>
                    <TableHead>Validé par</TableHead>
                    <TableHead className="text-right">Montant</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {earnings.payouts.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {p.paidAt.toLocaleString("fr-FR")}
                      </TableCell>
                      <TableCell className="text-sm">{p.paymentMethod}</TableCell>
                      <TableCell className="font-mono text-xs">{p.reference ?? "—"}</TableCell>
                      <TableCell className="text-sm">
                        {p.paidBy.firstName} {p.paidBy.lastName}
                      </TableCell>
                      <TableCell className="text-right font-semibold text-emerald-600 tabular-nums">
                        {Number(p.amount).toFixed(3)} DT
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
