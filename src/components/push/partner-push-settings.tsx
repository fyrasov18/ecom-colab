"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Bell, CheckCheck, ExternalLink, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import type { PartnerPushPreferencesSnapshot } from "@/modules/push/preferences";
import { togglePartnerPushPreferenceAction } from "@/app/(partner)/mon-compte/push-actions";
import {
  markAllNotificationsReadDirect,
  markNotificationReadDirect,
} from "@/modules/notifications/actions";

export type PartnerNotificationPreview = {
  id: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

type Props = {
  initialPrefs: PartnerPushPreferencesSnapshot;
  recentNotifications: PartnerNotificationPreview[];
};

export function PartnerPushSettings({ initialPrefs, recentNotifications }: Props) {
  const [prefs, setPrefs] = useState(initialPrefs);
  const [items, setItems] = useState(recentNotifications);
  const [pending, startTransition] = useTransition();

  function handleToggle(
    field: "pushEnabled" | "ordersEnabled" | "financeEnabled" | "announcementsEnabled",
    actionKey: "PUSH_ENABLED" | "CAT_ORDERS" | "CAT_FINANCE" | "CAT_ANNOUNCEMENTS",
    checked: boolean,
  ) {
    setPrefs((prev) => ({ ...prev, [field]: checked }));
    startTransition(async () => {
      try {
        await togglePartnerPushPreferenceAction(actionKey, checked);
        toast.success("Préférence enregistrée.");
      } catch {
        toast.error("Impossible de mettre à jour cette préférence.");
      }
    });
  }

  function handleMarkRead(id: string) {
    startTransition(async () => {
      const res = await markNotificationReadDirect(id);
      if (res.ok) {
        setItems((prev) =>
          prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
        );
      }
    });
  }

  function handleMarkAllRead() {
    startTransition(async () => {
      const res = await markAllNotificationsReadDirect();
      if (res.ok) {
        const now = new Date().toISOString();
        setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
        toast.success("Toutes les notifications ont été marquées comme lues.");
      }
    });
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-primary" />
            <div>
              <CardTitle className="text-base">Préférences de notifications Push</CardTitle>
              <CardDescription>
                Choisissez les catégories de notifications que vous souhaitez recevoir.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
              <Checkbox
                checked={prefs.pushEnabled}
                disabled={pending}
                onCheckedChange={(v) => handleToggle("pushEnabled", "PUSH_ENABLED", Boolean(v))}
              />
              <div>
                <div className="text-sm font-medium">Activer les notifications Push</div>
                <div className="text-xs text-muted-foreground">
                  Interrupteur principal pour vos appareils enregistrés
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
              <Checkbox
                checked={prefs.ordersEnabled}
                disabled={pending || !prefs.pushEnabled}
                onCheckedChange={(v) => handleToggle("ordersEnabled", "CAT_ORDERS", Boolean(v))}
              />
              <div>
                <div className="text-sm font-medium">Commandes</div>
                <div className="text-xs text-muted-foreground">
                  Soumission, confirmation, expédition, livraison, retours
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
              <Checkbox
                checked={prefs.financeEnabled}
                disabled={pending || !prefs.pushEnabled}
                onCheckedChange={(v) => handleToggle("financeEnabled", "CAT_FINANCE", Boolean(v))}
              />
              <div>
                <div className="text-sm font-medium">Finances & retraits</div>
                <div className="text-xs text-muted-foreground">
                  Commissions créditées, solde, validation ou refus de retrait
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
              <Checkbox
                checked={prefs.announcementsEnabled}
                disabled={pending || !prefs.pushEnabled}
                onCheckedChange={(v) =>
                  handleToggle("announcementsEnabled", "CAT_ANNOUNCEMENTS", Boolean(v))
                }
              />
              <div>
                <div className="text-sm font-medium">Annonces & nouveautés</div>
                <div className="text-xs text-muted-foreground">
                  Nouveaux produits, offres et communications de l&apos;administration
                </div>
              </div>
            </label>
          </div>

          <div className="flex items-center gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              Les alertes critiques liées à la sécurité ou au statut de votre compte restent actives conformément à la politique de la plateforme.
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Historique récent de vos notifications</CardTitle>
              <CardDescription>
                Notifications personnelles et annonces reçues sur votre compte.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleMarkAllRead}
                disabled={pending || items.every((i) => i.readAt !== null)}
              >
                <CheckCheck className="me-1.5 h-3.5 w-3.5" />
                Tout marquer comme lu
              </Button>
              <Link
                href="/mes-notifications"
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                Tout voir
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucune notification pour le moment.</p>
          ) : (
            <div className="divide-y divide-border">
              {items.map((n) => (
                <div key={n.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{n.title}</span>
                      <Badge variant={n.readAt ? "outline" : "default"} className="text-[10px]">
                        {n.readAt ? "Lu" : "Nouveau"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{n.body}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(n.createdAt).toLocaleString("fr-FR")}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {!n.readAt && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => handleMarkRead(n.id)}
                        disabled={pending}
                      >
                        Marquer lu
                      </Button>
                    )}
                    {n.link && (
                      <Link
                        href={n.link}
                        className="text-xs font-medium text-primary hover:underline"
                      >
                        Ouvrir
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
