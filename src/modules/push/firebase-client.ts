"use client";

import type { FirebaseApp } from "firebase/app";
import type { MessagePayload } from "firebase/messaging";

function readClientFirebaseConfig() {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim();
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  const messagingSenderId = process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim();
  const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim();
  const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY?.trim();

  return { apiKey, authDomain, projectId, messagingSenderId, appId, vapidKey };
}

export function isFirebaseClientConfigured(): boolean {
  const c = readClientFirebaseConfig();
  return Boolean(
    c.apiKey && c.authDomain && c.projectId && c.messagingSenderId && c.appId && c.vapidKey,
  );
}

export function getMissingClientFirebaseVars(): string[] {
  const c = readClientFirebaseConfig();
  const missing: string[] = [];
  if (!c.apiKey) missing.push("NEXT_PUBLIC_FIREBASE_API_KEY");
  if (!c.authDomain) missing.push("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN");
  if (!c.projectId) missing.push("NEXT_PUBLIC_FIREBASE_PROJECT_ID");
  if (!c.messagingSenderId) missing.push("NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID");
  if (!c.appId) missing.push("NEXT_PUBLIC_FIREBASE_APP_ID");
  if (!c.vapidKey) missing.push("NEXT_PUBLIC_FIREBASE_VAPID_KEY");
  return missing;
}

export type DeviceEnvironmentInfo = {
  isSupported: boolean;
  isIOS: boolean;
  isStandalone: boolean;
  needsIosInstall: boolean;
  permission: NotificationPermission | "unsupported";
  deviceType: "mobile" | "tablet" | "desktop";
  browser: string;
};

export function detectDeviceEnvironment(): DeviceEnvironmentInfo {
  if (typeof window === "undefined") {
    return {
      isSupported: false,
      isIOS: false,
      isStandalone: false,
      needsIosInstall: false,
      permission: "unsupported",
      deviceType: "desktop",
      browser: "Unknown",
    };
  }

  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((navigator as { standalone?: boolean }).standalone);
  const needsIosInstall = isIOS && !isStandalone;

  const isSupported =
    !needsIosInstall &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window;

  const permission: NotificationPermission | "unsupported" =
    "Notification" in window ? Notification.permission : "unsupported";

  const isTablet = /iPad|Tablet|PlayBook|Silk/i.test(ua);
  const isMobile = !isTablet && /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const deviceType: "mobile" | "tablet" | "desktop" = isTablet
    ? "tablet"
    : isMobile
      ? "mobile"
      : "desktop";

  let browser = "Navigateur Web";
  if (isIOS && isStandalone) browser = "iOS PWA Safari";
  else if (isIOS) browser = "iOS Safari";
  else if (/EdgA?\//.test(ua)) browser = isMobile ? "Edge Mobile" : "Desktop Edge";
  else if (/Chrome\//.test(ua) && !/Edg/.test(ua)) browser = isMobile ? "Chrome Android" : "Desktop Chrome";
  else if (/Firefox\//.test(ua)) browser = isMobile ? "Firefox Mobile" : "Desktop Firefox";
  else if (/Safari\//.test(ua) && !/Chrome/.test(ua)) browser = "Desktop Safari";

  return {
    isSupported,
    isIOS,
    isStandalone,
    needsIosInstall,
    permission,
    deviceType,
    browser,
  };
}

async function getOrInitClientApp(): Promise<FirebaseApp | null> {
  const c = readClientFirebaseConfig();
  if (!c.apiKey || !c.authDomain || !c.projectId || !c.messagingSenderId || !c.appId) {
    return null;
  }
  const { getApp, getApps, initializeApp } = await import("firebase/app");
  if (getApps().length > 0) return getApp();
  return initializeApp({
    apiKey: c.apiKey,
    authDomain: c.authDomain,
    projectId: c.projectId,
    messagingSenderId: c.messagingSenderId,
    appId: c.appId,
  });
}

export type RegisterPushResult =
  | { ok: true; device: { id: string; deviceType: string; browser: string } }
  | { ok: false; error: string; permission?: NotificationPermission };

/**
 * Explicit user-triggered permission + SW registration + FCM token binding.
 * Never call automatically on page load.
 */
export async function registerPushDevice(): Promise<RegisterPushResult> {
  const env = detectDeviceEnvironment();
  if (env.needsIosInstall) {
    return {
      ok: false,
      error:
        "Sur iPhone/iPad (iOS 16.4+), ajoutez d'abord l'application à l'écran d'accueil via Partager → Sur l'écran d'accueil, puis ouvrez-la depuis l'icône installée.",
    };
  }
  if (!env.isSupported) {
    return {
      ok: false,
      error: "Ce navigateur ne prend pas en charge les notifications Web Push.",
    };
  }
  if (!isFirebaseClientConfigured()) {
    const missing = getMissingClientFirebaseVars();
    return {
      ok: false,
      error: `Configuration Firebase client incomplète (${missing.join(", ")}).`,
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return {
      ok: false,
      permission,
      error:
        permission === "denied"
          ? "L'autorisation de notification a été refusée. Activez-la dans les paramètres du navigateur pour ce site."
          : "L'autorisation de notification n'a pas été accordée.",
    };
  }

  const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js", {
    scope: "/",
  });
  await navigator.serviceWorker.ready;

  const app = await getOrInitClientApp();
  const { vapidKey } = readClientFirebaseConfig();
  if (!app || !vapidKey) {
    return { ok: false, error: "Impossible d'initialiser Firebase Messaging." };
  }

  const { getMessaging, getToken } = await import("firebase/messaging");
  const messaging = getMessaging(app);
  const fcmToken = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: registration,
  });

  if (!fcmToken) {
    return {
      ok: false,
      error: "Impossible d'obtenir un jeton FCM depuis ce navigateur.",
    };
  }

  const response = await fetch("/api/push/devices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fcmToken,
      deviceType: env.deviceType,
      browser: env.browser,
      userAgent: navigator.userAgent.slice(0, 480),
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    device?: { id: string; deviceType: string; browser: string };
  };

  if (!response.ok || !data.ok || !data.device) {
    return {
      ok: false,
      error: data.error || "Erreur lors de l'enregistrement de l'appareil.",
    };
  }

  return { ok: true, device: data.device };
}

/**
 * Listens for foreground FCM messages when the app is open and focused.
 * Returns an unsubscribe function.
 */
export function subscribeForegroundMessages(
  onPayload: (payload: MessagePayload) => void,
): () => void {
  if (typeof window === "undefined" || !isFirebaseClientConfigured()) {
    return () => {};
  }
  const env = detectDeviceEnvironment();
  if (!env.isSupported || env.permission !== "granted") {
    return () => {};
  }

  let cancelled = false;
  let unsubscribeImpl: (() => void) | null = null;

  void (async () => {
    try {
      const app = await getOrInitClientApp();
      if (!app || cancelled) return;
      const { getMessaging, onMessage } = await import("firebase/messaging");
      if (cancelled) return;
      const messaging = getMessaging(app);
      unsubscribeImpl = onMessage(messaging, onPayload);
    } catch {
      // Ignore foreground listener init failures
    }
  })();

  return () => {
    cancelled = true;
    if (unsubscribeImpl) unsubscribeImpl();
  };
}
