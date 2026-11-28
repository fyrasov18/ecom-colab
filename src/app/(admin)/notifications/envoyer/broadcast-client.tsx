"use client";

import { useEffect, useState, useTransition } from "react";
import { Bell, CheckCircle2, Eye, Megaphone, Send, Users } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { BroadcastAudienceInput } from "@/modules/push/broadcast";
import { estimateAudienceAction, sendPartnerBroadcastAction } from "./actions";

type PartnerOption = {
  id: string;
  displayName: string;
  code: string;
};

type LevelOption = {
  id: string;
  name: string;
};

type Props = {
  partners: PartnerOption[];
  levels: LevelOption[];
};

export function BroadcastClient({ partners, levels }: Props) {
  const [mode, setMode] = useState<"ALL" | "SELECTED" | "PERFORMANCE_LEVEL" | "FILTER">("ALL");
  const [selectedPartnerIds, setSelectedPartnerIds] = useState<string[]>([]);
  const [partnerSearch, setPartnerSearch] = useState("");
  const [levelId, setLevelId] = useState<string>(levels[0]?.id ?? "");
  const [filterStatus, setFilterStatus] = useState<"ACTIVE" | "PENDING" | "SUSPENDED">("ACTIVE");
  const [filterOrders, setFilterOrders] = useState<"" | "YES" | "NO">("");

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [targetUrl, setTargetUrl] = useState("/catalogue");

  const [estimatedCount, setEstimatedCount] = useState<number>(partners.length);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [campaignId, setCampaignId] = useState(() => crypto.randomUUID());
  const [resultSummary, setResultSummary] = useState<{
    totalRecipients: number;
    notifiedUsers: number;
    pushSentDevices: number;
    pushFailedDevices: number;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function buildAudience(): BroadcastAudienceInput {
    if (mode === "ALL") return { mode: "ALL" };
    if (mode === "SELECTED") return { mode: "SELECTED", partnerIds: selectedPartnerIds };
    if (mode === "PERFORMANCE_LEVEL") {
      return { mode: "PERFORMANCE_LEVEL", performanceLevelId: levelId };
    }
    return {
      mode: "FILTER",
      status: filterStatus,
      hasOrders: filterOrders === "" ? undefined : filterOrders,
    };
  }

  useEffect(() => {
    let cancelled = false;
    const audience =
      mode === "ALL"
        ? ({ mode: "ALL" } as const)
        : mode === "SELECTED"
          ? ({ mode: "SELECTED", partnerIds: selectedPartnerIds } as const)
          : mode === "PERFORMANCE_LEVEL"
            ? ({ mode: "PERFORMANCE_LEVEL", performanceLevelId: levelId } as const)
            : ({
                mode: "FILTER",
                status: filterStatus,
                hasOrders: filterOrders === "" ? undefined : filterOrders,
              } as const);

    estimateAudienceAction(audience).then((res) => {
      if (!cancelled) setEstimatedCount(res.count);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, selectedPartnerIds, levelId, filterStatus, filterOrders]);

  function togglePartner(id: string) {
    setSelectedPartnerIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function handleConfirmSend() {
    setResultSummary(null);
    startTransition(async () => {
      const res = await sendPartnerBroadcastAction({
        campaignId,
        title,
        body,
        imageUrl: imageUrl.trim() || null,
        targetUrl: targetUrl.trim() || "/mes-notifications",
        audience: buildAudience(),
      });

      setConfirmOpen(false);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }

      setResultSummary({
        totalRecipients: res.totalRecipients,
        notifiedUsers: res.notifiedUsers,
        pushSentDevices: res.pushSentDevices,
        pushFailedDevices: res.pushFailedDevices,
      });
      setCampaignId(crypto.randomUUID());
      toast.success(`Annonce envoyée à ${res.notifiedUsers} partenaire(s) !`);
    });
  }

  const filteredPartners = partners.filter((p) => {
    if (!partnerSearch.trim()) return true;
    const q = partnerSearch.toLowerCase();
    return p.displayName.toLowerCase().includes(q) || p.code.toLowerCase().includes(q);
  });

  const canSubmit = title.trim().length >= 2 && body.trim().length >= 2 && estimatedCount > 0;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {/* Left: Composer & Audience */}
      <div className="space-y-6 lg:col-span-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-primary" />
              <div>
                <CardTitle className="text-base">1. Audience cible</CardTitle>
                <CardDescription>
                  Choisissez les partenaires qui recevront cette notification Push.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["ALL", "Tous les partenaires actifs"],
                  ["SELECTED", "Partenaires sélectionnés"],
                  ["PERFORMANCE_LEVEL", "Par niveau de performance"],
                  ["FILTER", "Par filtre plateforme"],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  variant={mode === key ? "default" : "outline"}
                  className="justify-start"
                  onClick={() => setMode(key)}
                >
                  {label}
                </Button>
              ))}
            </div>

            {mode === "SELECTED" && (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <Input
                  placeholder="Rechercher un partenaire par nom ou code..."
                  value={partnerSearch}
                  onChange={(e) => setPartnerSearch(e.target.value)}
                />
                <div className="max-h-52 space-y-1.5 overflow-y-auto pt-1">
                  {filteredPartners.map((p) => (
                    <label
                      key={p.id}
                      className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-muted/50"
                    >
                      <span>
                        <strong>{p.displayName}</strong> ({p.code})
                      </span>
                      <Checkbox
                        checked={selectedPartnerIds.includes(p.id)}
                        onCheckedChange={() => togglePartner(p.id)}
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}

            {mode === "PERFORMANCE_LEVEL" && (
              <div className="space-y-1.5">
                <Label>Niveau de performance</Label>
                <NativeSelect value={levelId} onChange={(e) => setLevelId(e.target.value)}>
                  {levels.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}

            {mode === "FILTER" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Statut partenaire</Label>
                  <NativeSelect
                    value={filterStatus}
                    onChange={(e) =>
                      setFilterStatus(e.target.value as "ACTIVE" | "PENDING" | "SUSPENDED")
                    }
                  >
                    <option value="ACTIVE">Actifs</option>
                    <option value="PENDING">En attente</option>
                    <option value="SUSPENDED">Suspendus</option>
                  </NativeSelect>
                </div>
                <div className="space-y-1.5">
                  <Label>Historique commandes</Label>
                  <NativeSelect
                    value={filterOrders}
                    onChange={(e) => setFilterOrders(e.target.value as "" | "YES" | "NO")}
                  >
                    <option value="">Tous</option>
                    <option value="YES">Avec au moins 1 commande</option>
                    <option value="NO">Aucune commande</option>
                  </NativeSelect>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2 text-xs">
              <span>Destinataires estimés :</span>
              <Badge variant="default">{estimatedCount} partenaire(s)</Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Megaphone className="h-5 w-5 text-primary" />
              <div>
                <CardTitle className="text-base">2. Contenu de la notification</CardTitle>
                <CardDescription>
                  Rédigez le titre, le message et le lien de destination.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="bc-title">Titre *</Label>
              <Input
                id="bc-title"
                placeholder="Ex: 🔥 Nouveau produit gagnant disponible !"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={140}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bc-body">Message *</Label>
              <textarea
                id="bc-body"
                className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="Ex: Découvrez notre nouvelle collection avec marge majorée dès aujourd'hui."
                value={body}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setBody(e.target.value)}
                rows={3}
                maxLength={500}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bc-url">URL de destination (optionnel)</Label>
                <Input
                  id="bc-url"
                  placeholder="/catalogue"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bc-img">Image URL (optionnel)</Label>
                <Input
                  id="bc-img"
                  placeholder="https://..."
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                />
              </div>
            </div>

            {!confirmOpen ? (
              <Button
                type="button"
                disabled={!canSubmit || pending}
                onClick={() => setConfirmOpen(true)}
              >
                <Send className="me-2 h-4 w-4" />
                Préparer l&apos;envoi ({estimatedCount} destinataire(s))
              </Button>
            ) : (
              <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
                <p className="text-sm font-medium text-foreground">
                  Confirmer l&apos;envoi de cette notification à{" "}
                  <strong>{estimatedCount} partenaire(s)</strong> ?
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={handleConfirmSend} disabled={pending}>
                    <Send className="me-2 h-4 w-4" />
                    {pending ? "Envoi en cours..." : "Confirmer et envoyer"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setConfirmOpen(false)}
                    disabled={pending}
                  >
                    Annuler
                  </Button>
                </div>
              </div>
            )}

            {resultSummary && (
              <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  Campagne enregistrée : <strong>{resultSummary.notifiedUsers}</strong>{" "}
                  partenaire(s) notifié(s) · <strong>{resultSummary.pushSentDevices}</strong>{" "}
                  appareil(s) Push livré(s) · {resultSummary.pushFailedDevices} échec(s).
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Right: Live Preview */}
      <div>
        <Card className="sticky top-6">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-primary" />
              <CardTitle className="text-sm">Aperçu mobile</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <div className="rounded-xl border border-border bg-muted/30 p-3.5 shadow-sm">
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <Bell className="h-3.5 w-3.5 text-emerald-600" />
                <span>EcomPartner · À l&apos;instant</span>
              </div>
              <div className="mt-1.5 text-sm font-semibold text-foreground">
                {title.trim() || "Titre de la notification"}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {body.trim() || "Votre message apparaîtra ici sur le smartphone du partenaire."}
              </p>
              {imageUrl.trim() && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageUrl.trim()}
                  alt="Aperçu"
                  className="mt-2 max-h-36 w-full rounded-md object-cover"
                />
              )}
              <div className="mt-2 text-[11px] text-primary">
                Destination : {targetUrl.trim() || "/mes-notifications"}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
