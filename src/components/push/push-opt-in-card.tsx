"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { Bell, BellOff, CheckCircle2, Info, Send, Smartphone, Trash2, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  detectDeviceEnvironment,
  isFirebaseClientConfigured,
  registerPushDevice,
  type DeviceEnvironmentInfo,
} from "@/modules/push/firebase-client";

export type UserPushDeviceDTO = {
  id: string;
  deviceType: string;
  browser: string;
  isActive: boolean;
  createdAt: string;
  lastSeenAt: string;
};

type Props = {
  initialDevices: UserPushDeviceDTO[];
  onSendTest?: () => Promise<{
    ok: boolean;
    configured: boolean;
    deviceCount: number;
    successCount: number;
    failureCount: number;
    errors: string[];
  }>;
  title?: string;
  description?: string;
};

export function PushOptInCard({
  initialDevices,
  onSendTest,
  title = "Notifications Push sur cet appareil",
  description = "Recevez les alertes importantes en temps réel sur votre smartphone ou ordinateur, même lorsque l'application est fermée.",
}: Props) {
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [envOverride, setEnvOverride] = useState<DeviceEnvironmentInfo | null>(null);
  const env = envOverride ?? (hydrated ? detectDeviceEnvironment() : null);
  const clientConfigured = hydrated ? isFirebaseClientConfigured() : true;
  const [devices, setDevices] = useState<UserPushDeviceDTO[]>(initialDevices);
  const [registering, setRegistering] = useState(false);
  const [testPending, startTestTransition] = useTransition();
  const [testResult, setTestResult] = useState<string | null>(null);

  async function handleEnable() {
    setRegistering(true);
    setTestResult(null);
    try {
      const res = await registerPushDevice();
      setEnvOverride(detectDeviceEnvironment());
      if (!res.ok) {
        toast.error(res.error);
        return;
      }

      const nowIso = new Date().toISOString();
      setDevices((prev) => {
        const filtered = prev.filter((d) => d.id !== res.device.id);
        return [
          {
            id: res.device.id,
            deviceType: res.device.deviceType,
            browser: res.device.browser,
            isActive: true,
            createdAt: nowIso,
            lastSeenAt: nowIso,
          },
          ...filtered,
        ];
      });
      toast.success("Appareil enregistré pour les notifications Push !");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erreur lors de l'activation.");
    } finally {
      setRegistering(false);
    }
  }

  async function handleRemoveDevice(deviceId: string) {
    const res = await fetch(`/api/push/devices?id=${encodeURIComponent(deviceId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setDevices((prev) => prev.filter((d) => d.id !== deviceId));
      toast.success("Appareil supprimé.");
    } else {
      toast.error("Impossible de supprimer cet appareil.");
    }
  }

  function handleSendTest() {
    if (!onSendTest) return;
    setTestResult(null);
    startTestTransition(async () => {
      const res = await onSendTest();
      if (res.ok) {
        const msg = `Envoyée avec succès à ${res.successCount}/${res.deviceCount} appareil(s).`;
        setTestResult(msg);
        toast.success(msg);
      } else {
        const errDetail = res.errors.join(" | ") || "Échec de l'envoi.";
        setTestResult(`Échec (${res.failureCount}/${res.deviceCount}) : ${errDetail}`);
        toast.error(errDetail);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <Bell className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base">{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </div>
          </div>
          {env && (
            <Badge variant={env.permission === "granted" ? "default" : "secondary"}>
              {env.permission === "granted"
                ? "Autorisé"
                : env.permission === "denied"
                  ? "Refusé"
                  : env.permission === "default"
                    ? "Non activé"
                    : "Non supporté"}
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {!clientConfigured && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              Configuration Firebase Web SDK incomplète (`NEXT_PUBLIC_FIREBASE_*`). Ajoutez les variables Firebase dans Vercel puis redéployez pour activer l&apos;enregistrement des appareils.
            </div>
          </div>
        )}

        {env?.needsIosInstall && (
          <div className="flex items-start gap-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-blue-900 dark:text-blue-200">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-semibold">Installation requise sur iPhone / iPad (iOS 16.4+) :</p>
              <ol className="list-decimal space-y-0.5 ps-4">
                <li>Appuyez sur le bouton <strong>Partager</strong> dans Safari.</li>
                <li>Sélectionnez <strong>Sur l&apos;écran d&apos;accueil</strong>.</li>
                <li>Ouvrez EcomPartner depuis l&apos;icône installée sur votre écran d&apos;accueil, puis cliquez sur <strong>Activer les notifications</strong>.</li>
              </ol>
            </div>
          </div>
        )}

        {env && !env.needsIosInstall && !env.isSupported && (
          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            <BellOff className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Ce navigateur ne prend pas en charge les notifications Web Push. Utilisez Chrome, Edge, ou Safari iOS 16.4+ installé sur l&apos;écran d&apos;accueil.
            </span>
          </div>
        )}

        {env?.permission === "denied" && (
          <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
            <BellOff className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Les notifications sont bloquées par votre navigateur. Ouvrez les paramètres du site (icône cadenas dans la barre d&apos;adresse) et autorisez les notifications pour ce site.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            onClick={handleEnable}
            disabled={registering || !env?.isSupported || !clientConfigured || env?.permission === "denied"}
          >
            <Bell className="me-2 h-4 w-4" />
            {registering
              ? "Enregistrement..."
              : env?.permission === "granted"
                ? "Ré-enregistrer cet appareil"
                : "Activer les notifications"}
          </Button>

          {onSendTest && (
            <Button
              type="button"
              variant="outline"
              onClick={handleSendTest}
              disabled={testPending || devices.length === 0}
            >
              <Send className="me-2 h-4 w-4" />
              {testPending ? "Envoi en cours..." : "Envoyer une notification de test"}
            </Button>
          )}
        </div>

        {testResult && (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{testResult}</span>
          </div>
        )}

        {devices.length > 0 && (
          <div className="space-y-2 pt-2">
            <div className="text-xs font-medium text-muted-foreground">
              Appareils enregistrés sur votre compte ({devices.length})
            </div>
            <div className="divide-y divide-border rounded-lg border border-border">
              {devices.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <Smartphone className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="font-medium text-foreground">
                        {d.browser} · <span className="capitalize">{d.deviceType}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Dernière activité : {new Date(d.lastSeenAt).toLocaleString("fr-FR")}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={d.isActive ? "default" : "secondary"}>
                      {d.isActive ? "Actif" : "Inactif"}
                    </Badge>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      onClick={() => handleRemoveDevice(d.id)}
                      title="Supprimer cet appareil"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
