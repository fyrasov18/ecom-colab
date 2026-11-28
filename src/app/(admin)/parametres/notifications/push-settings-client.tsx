"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ExternalLink,
  History,
  Settings2,
  Smartphone,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { PushOptInCard, type UserPushDeviceDTO } from "@/components/push/push-opt-in-card";
import { PUSH_EVENT_LIST, type PushCategory } from "@/modules/push/events";
import type { PushSettingsSnapshot } from "@/modules/push/preferences";
import {
  removePushDeviceAdminAction,
  sendTestPushAdminAction,
  toggleEventPushSettingAction,
  toggleGlobalPushSettingAction,
} from "./actions";

export type AdminDeviceRow = UserPushDeviceDTO & {
  userId: string;
  userName: string;
  userEmail: string;
  userRole: string;
};

export type AdminHistoryRow = {
  id: string;
  title: string;
  body: string;
  type: string;
  eventType: string | null;
  recipientName: string;
  recipientEmail: string;
  deliveryStatus: string;
  deliveryError: string | null;
  isRead: boolean;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  link: string | null;
  createdAt: string;
  sentAt: string | null;
};

type Props = {
  canManage: boolean;
  adminDiag: { configured: boolean; missing: string[] };
  initialSettings: PushSettingsSnapshot;
  myDevices: UserPushDeviceDTO[];
  allDevices: AdminDeviceRow[];
  history: AdminHistoryRow[];
};

const CATEGORY_LABELS: Record<PushCategory, string> = {
  PARTNERS: "Partenaires & Comptes",
  ORDERS: "Commandes & Expéditions",
  FINANCE: "Finance & Retraits",
  PRODUCTS: "Produits & Stocks",
  SYSTEM: "Activité & Alertes Système",
};

type HistoryFilter = "ALL" | "ORDERS" | "PARTNERS" | "FINANCE" | "SYSTEM";

export function PushSettingsClient({
  canManage,
  adminDiag,
  initialSettings,
  myDevices,
  allDevices,
  history,
}: Props) {
  const [settings, setSettings] = useState<PushSettingsSnapshot>(initialSettings);
  const [devices, setDevices] = useState<AdminDeviceRow[]>(allDevices);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("ALL");
  const [eventChannel, setEventChannel] = useState<"ADMIN" | "PARTNER">("ADMIN");
  const [pending, startTransition] = useTransition();

  function handleGlobalToggle(
    key: "PUSH_ENABLED" | "ADMIN_ENABLED" | "PARTNER_ENABLED",
    checked: boolean,
  ) {
    if (!canManage) return;
    setSettings((prev) => ({
      ...prev,
      pushEnabled: key === "PUSH_ENABLED" ? checked : prev.pushEnabled,
      adminEnabled: key === "ADMIN_ENABLED" ? checked : prev.adminEnabled,
      partnerEnabled: key === "PARTNER_ENABLED" ? checked : prev.partnerEnabled,
    }));
    startTransition(async () => {
      try {
        await toggleGlobalPushSettingAction(key, checked);
        toast.success("Paramètre enregistré.");
      } catch {
        toast.error("Impossible de mettre à jour ce paramètre.");
      }
    });
  }

  function handleEventToggle(role: "ADMIN" | "PARTNER", eventType: string, checked: boolean) {
    if (!canManage) return;
    setSettings((prev) => ({
      ...prev,
      adminEvents:
        role === "ADMIN" ? { ...prev.adminEvents, [eventType]: checked } : prev.adminEvents,
      partnerEvents:
        role === "PARTNER"
          ? { ...prev.partnerEvents, [eventType]: checked }
          : prev.partnerEvents,
    }));
    startTransition(async () => {
      try {
        await toggleEventPushSettingAction(role, eventType, checked);
        toast.success("Préférence d'événement enregistrée.");
      } catch {
        toast.error("Impossible de modifier cette préférence.");
      }
    });
  }

  function handleRemoveDevice(deviceId: string) {
    if (!canManage) return;
    startTransition(async () => {
      try {
        await removePushDeviceAdminAction(deviceId);
        setDevices((prev) => prev.filter((d) => d.id !== deviceId));
        toast.success("Appareil supprimé.");
      } catch {
        toast.error("Suppression impossible.");
      }
    });
  }

  const filteredHistory = history.filter((item) => {
    if (historyFilter === "ALL") return true;
    if (historyFilter === "ORDERS") return item.type === "ORDER_STATUS";
    if (historyFilter === "PARTNERS") return item.type === "PARTNER";
    if (historyFilter === "FINANCE") {
      return item.type === "WITHDRAWAL" || item.type === "EARNING" || item.type === "SETTLEMENT";
    }
    if (historyFilter === "SYSTEM") {
      return item.type === "SYSTEM" || item.type === "ANNOUNCEMENT" || item.type === "STOCK";
    }
    return true;
  });

  const categories: PushCategory[] = ["PARTNERS", "ORDERS", "FINANCE", "PRODUCTS", "SYSTEM"];

  return (
    <div className="space-y-6">
      {/* Firebase Admin SDK Status */}
      {!adminDiag.configured ? (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="space-y-1">
            <div className="font-semibold">Firebase Admin SDK non configuré</div>
            <p className="text-xs">
              Variables serveur manquantes :{" "}
              <code className="rounded bg-black/10 px-1 py-0.5 font-mono">
                {adminDiag.missing.join(", ")}
              </code>
              . Les notifications in-app sont enregistrées, mais l&apos;envoi Push FCM nécessite ces variables sur Vercel.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Firebase Admin SDK configuré et prêt pour l&apos;envoi des notifications Push FCM.</span>
        </div>
      )}

      {/* Current Device Opt-In + Test Notification */}
      <PushOptInCard
        initialDevices={myDevices}
        onSendTest={sendTestPushAdminAction}
        title="Cet appareil administrateur (Opt-In & Test)"
        description="Enregistrez ce smartphone ou navigateur pour recevoir les alertes temps réel, puis envoyez une notification de test."
      />

      {/* A. General Settings */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Settings2 className="h-5 w-5 text-primary" />
            <div>
              <CardTitle className="text-base">Paramètres généraux Push</CardTitle>
              <CardDescription>
                Activez ou désactivez globalement les notifications Push par audience.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
            <Checkbox
              checked={settings.pushEnabled}
              disabled={!canManage || pending}
              onCheckedChange={(v) => handleGlobalToggle("PUSH_ENABLED", Boolean(v))}
            />
            <div>
              <div className="text-sm font-medium">Notifications Push</div>
              <div className="text-xs text-muted-foreground">Interrupteur principal FCM</div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
            <Checkbox
              checked={settings.adminEnabled}
              disabled={!canManage || pending || !settings.pushEnabled}
              onCheckedChange={(v) => handleGlobalToggle("ADMIN_ENABLED", Boolean(v))}
            />
            <div>
              <div className="text-sm font-medium">Alertes Administrateur</div>
              <div className="text-xs text-muted-foreground">Commandes, partenaires, retraits</div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
            <Checkbox
              checked={settings.partnerEnabled}
              disabled={!canManage || pending || !settings.pushEnabled}
              onCheckedChange={(v) => handleGlobalToggle("PARTNER_ENABLED", Boolean(v))}
            />
            <div>
              <div className="text-sm font-medium">Alertes Partenaires</div>
              <div className="text-xs text-muted-foreground">Statuts, commissions, annonces</div>
            </div>
          </label>
        </CardContent>
      </Card>

      {/* B. Event Settings */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-primary" />
              <div>
                <CardTitle className="text-base">Préférences par événement</CardTitle>
                <CardDescription>
                  Activez ou désactivez individuellement chaque événement Push.
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={eventChannel === "ADMIN" ? "default" : "outline"}
                onClick={() => setEventChannel("ADMIN")}
              >
                Canal Admin
              </Button>
              <Button
                type="button"
                size="sm"
                variant={eventChannel === "PARTNER" ? "default" : "outline"}
                onClick={() => setEventChannel("PARTNER")}
              >
                Canal Partenaire
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {categories.map((cat) => {
            const items = PUSH_EVENT_LIST.filter((e) =>
              eventChannel === "ADMIN" ? e.adminSupported && e.category === cat : e.partnerSupported && e.category === cat,
            );
            if (items.length === 0) return null;

            return (
              <div key={cat} className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {CATEGORY_LABELS[cat]}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {items.map((evt) => {
                    const checked =
                      eventChannel === "ADMIN"
                        ? Boolean(settings.adminEvents[evt.key])
                        : Boolean(settings.partnerEvents[evt.key]);
                    return (
                      <label
                        key={evt.key}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5 text-sm hover:bg-muted/40"
                      >
                        <div>
                          <div className="font-medium text-foreground">{evt.labelFr}</div>
                          <div className="text-[11px] text-muted-foreground">{evt.key}</div>
                        </div>
                        <Checkbox
                          checked={checked}
                          disabled={!canManage || pending}
                          onCheckedChange={(v) =>
                            handleEventToggle(eventChannel, evt.key, Boolean(v))
                          }
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* C. Device Management */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-primary" />
            <div>
              <CardTitle className="text-base">
                Appareils enregistrés ({devices.length})
              </CardTitle>
              <CardDescription>
                Tous les appareils abonnés aux notifications Push sur la plateforme.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {devices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aucun appareil enregistré pour le moment.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pe-3 font-medium">Utilisateur</th>
                    <th className="py-2 pe-3 font-medium">Appareil / Navigateur</th>
                    <th className="py-2 pe-3 font-medium">Inscription</th>
                    <th className="py-2 pe-3 font-medium">Dernière activité</th>
                    <th className="py-2 pe-3 font-medium">Statut</th>
                    <th className="py-2 text-end font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {devices.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2.5 pe-3">
                        <div className="font-medium text-foreground">{d.userName}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {d.userEmail} · {d.userRole}
                        </div>
                      </td>
                      <td className="py-2.5 pe-3">
                        <div className="font-medium">{d.browser}</div>
                        <div className="capitalize text-muted-foreground">{d.deviceType}</div>
                      </td>
                      <td className="py-2.5 pe-3 text-muted-foreground">
                        {new Date(d.createdAt).toLocaleDateString("fr-FR")}
                      </td>
                      <td className="py-2.5 pe-3 text-muted-foreground">
                        {new Date(d.lastSeenAt).toLocaleString("fr-FR")}
                      </td>
                      <td className="py-2.5 pe-3">
                        <Badge variant={d.isActive ? "default" : "secondary"}>
                          {d.isActive ? "Actif" : "Expiré"}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-end">
                        {canManage && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            onClick={() => handleRemoveDevice(d.id)}
                            disabled={pending}
                            title="Supprimer cet appareil"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* E. Notification History */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="h-5 w-5 text-primary" />
              <div>
                <CardTitle className="text-base">Historique des notifications</CardTitle>
                <CardDescription>
                  Journal des notifications envoyées, statuts de livraison FCM et lecture.
                </CardDescription>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["ALL", "Toutes"],
                  ["ORDERS", "Commandes"],
                  ["PARTNERS", "Partenaires"],
                  ["FINANCE", "Finance"],
                  ["SYSTEM", "Alertes système"],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={historyFilter === key ? "default" : "outline"}
                  onClick={() => setHistoryFilter(key)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {filteredHistory.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aucune notification dans cette catégorie.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {filteredHistory.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{item.title}</span>
                      {item.eventType && (
                        <Badge variant="outline" className="text-[10px]">
                          {item.eventType}
                        </Badge>
                      )}
                      <Badge
                        variant={
                          item.deliveryStatus === "SENT"
                            ? "default"
                            : item.deliveryStatus === "FAILED"
                              ? "destructive"
                              : "secondary"
                        }
                        className="text-[10px]"
                      >
                        {item.deliveryStatus}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {item.isRead ? "Lu" : "Non lu"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{item.body}</p>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                      <span>Destinataire : {item.recipientName}</span>
                      <span>· {new Date(item.createdAt).toLocaleString("fr-FR")}</span>
                      {item.relatedEntityType && (
                        <span>
                          · {item.relatedEntityType}
                          {item.relatedEntityId ? ` (${item.relatedEntityId.slice(0, 8)}…)` : ""}
                        </span>
                      )}
                    </div>
                    {item.deliveryError && (
                      <p className="text-[11px] text-destructive">
                        Erreur : {item.deliveryError}
                      </p>
                    )}
                  </div>
                  {item.link && (
                    <Link
                      href={item.link}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      Ouvrir
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
