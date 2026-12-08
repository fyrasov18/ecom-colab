"use client";

import { useEffect, useSyncExternalStore } from "react";
import { formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";
import { Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type {
  PartnerPresenceItem,
  PartnersPresenceResponse,
} from "@/modules/presence/schemas";

const POLL_INTERVAL_MS = 30_000;

/* Shared module-level store so N mounted badges/cards share 1 poller & 1 request. */
let sharedPresence: PartnersPresenceResponse | null = null;
let sharedInterval: ReturnType<typeof setInterval> | null = null;
let sharedInitialTimer: ReturnType<typeof setTimeout> | null = null;
let inflightFetch: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) listener();
}

async function fetchSharedPresence() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  if (inflightFetch) return inflightFetch;

  inflightFetch = (async () => {
    try {
      const res = await fetch("/api/presence/partners", { cache: "no-store" });
      if (!res.ok) return;
      sharedPresence = (await res.json()) as PartnersPresenceResponse;
      notifyListeners();
    } catch {
      // Ignore transient polling errors
    } finally {
      inflightFetch = null;
    }
  })();

  return inflightFetch;
}

function subscribePresence(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    sharedInitialTimer = setTimeout(() => {
      void fetchSharedPresence();
    }, 0);
    sharedInterval = setInterval(() => {
      void fetchSharedPresence();
    }, POLL_INTERVAL_MS);
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (sharedInitialTimer) {
        clearTimeout(sharedInitialTimer);
        sharedInitialTimer = null;
      }
      if (sharedInterval) {
        clearInterval(sharedInterval);
        sharedInterval = null;
      }
    }
  };
}

function getPresenceSnapshot() {
  return sharedPresence;
}

export function formatPresenceLabel(
  status: "online" | "offline",
  lastSeenAt: string | null,
): string {
  if (status === "online") return "En ligne";
  if (!lastSeenAt) return "Jamais connecté";
  const parsed = new Date(lastSeenAt);
  if (Number.isNaN(parsed.getTime())) return "Jamais connecté";
  const distance = formatDistanceToNow(parsed, { locale: fr });
  return `Hors ligne depuis il y a ${distance}`;
}

function usePartnersPresencePolling(initialData?: PartnersPresenceResponse | null) {
  useEffect(() => {
    if (initialData && !sharedPresence) {
      sharedPresence = initialData;
      notifyListeners();
    }
  }, [initialData]);

  const live = useSyncExternalStore(
    subscribePresence,
    getPresenceSnapshot,
    () => initialData ?? null,
  );
  return live ?? initialData ?? null;
}

export function PartnerPresenceSummaryCard({
  initialData,
}: {
  initialData?: PartnersPresenceResponse | null;
}) {
  const data = usePartnersPresencePolling(initialData);
  const onlineCount = data?.onlineCount ?? 0;
  const totalCount = data?.totalCount ?? 0;

  return (
    <Card className="border-emerald-500/20 bg-card shadow-soft">
      <CardContent className="flex items-center justify-between gap-4 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  onlineCount > 0 ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground/40"
                }`}
              />
              <span className="text-base font-semibold text-foreground">
                {onlineCount} {onlineCount <= 1 ? "partenaire en ligne" : "partenaires en ligne"}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Présence en temps réel sur {totalCount} partenaire(s) actif(s)
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function PartnerPresenceBadge({
  partnerId,
  initialItem,
}: {
  partnerId: string;
  initialItem?: PartnerPresenceItem | null;
}) {
  const data = usePartnersPresencePolling();
  const live = data?.partners.find((p) => p.partnerId === partnerId) ?? initialItem;

  const status = live?.status ?? "offline";
  const lastSeenAt = live?.lastSeenAt ?? null;
  const label = formatPresenceLabel(status, lastSeenAt);

  return (
    <div className="inline-flex items-center gap-1.5 text-xs">
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${
          status === "online" ? "bg-emerald-500" : "bg-muted-foreground/50"
        }`}
        aria-hidden="true"
      />
      <span className={status === "online" ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>
        {label}
      </span>
    </div>
  );
}
