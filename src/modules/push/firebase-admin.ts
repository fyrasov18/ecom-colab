import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getMessaging, type Messaging } from "firebase-admin/messaging";

const INVALID_TOKEN_ERROR_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/mismatched-credential",
]);

function readAdminConfig() {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL?.trim();
  const rawKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.trim();
  const privateKey = rawKey ? rawKey.replace(/\\n/g, "\n") : undefined;

  return { projectId, clientEmail, privateKey };
}

export function isFirebaseAdminConfigured(): boolean {
  const { projectId, clientEmail, privateKey } = readAdminConfig();
  return Boolean(projectId && clientEmail && privateKey);
}

export function getFirebaseAdminDiagnostics() {
  const { projectId, clientEmail, privateKey } = readAdminConfig();
  const missing: string[] = [];
  if (!projectId) missing.push("FIREBASE_ADMIN_PROJECT_ID");
  if (!clientEmail) missing.push("FIREBASE_ADMIN_CLIENT_EMAIL");
  if (!privateKey) missing.push("FIREBASE_ADMIN_PRIVATE_KEY");

  return {
    configured: missing.length === 0,
    missing,
  };
}

function getOrInitAdminApp(): App | null {
  const { projectId, clientEmail, privateKey } = readAdminConfig();
  if (!projectId || !clientEmail || !privateKey) {
    return null;
  }

  const existing = getApps()[0];
  if (existing) return existing;

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

export function getFirebaseMessaging(): Messaging | null {
  const app = getOrInitAdminApp();
  if (!app) return null;
  return getMessaging(app);
}

export type MulticastPushPayload = {
  tokens: string[];
  title: string;
  body: string;
  link?: string;
  tag?: string;
  notificationId?: string;
  icon?: string;
  imageUrl?: string;
};

export type MulticastPushResult = {
  configured: boolean;
  successCount: number;
  failureCount: number;
  invalidTokens: string[];
  errors: string[];
};

/**
 * Sends a data-only FCM multicast message with high-priority WebPush/Android hints.
 * Data-only payloads ensure the Service Worker renders the notification once in the
 * background and foreground `onMessage` handles in-app toasts without duplicates.
 */
export async function sendMulticastPush(
  payload: MulticastPushPayload,
): Promise<MulticastPushResult> {
  if (payload.tokens.length === 0) {
    return {
      configured: isFirebaseAdminConfigured(),
      successCount: 0,
      failureCount: 0,
      invalidTokens: [],
      errors: [],
    };
  }

  const messaging = getFirebaseMessaging();
  if (!messaging) {
    const diag = getFirebaseAdminDiagnostics();
    return {
      configured: false,
      successCount: 0,
      failureCount: payload.tokens.length,
      invalidTokens: [],
      errors: [
        `Firebase Admin SDK non configuré (variables manquantes : ${diag.missing.join(", ")}).`,
      ],
    };
  }

  try {
    const response = await messaging.sendEachForMulticast({
      tokens: payload.tokens,
      data: {
        title: payload.title,
        body: payload.body,
        link: payload.link ?? "/",
        icon: payload.icon ?? "/brand/app-icon.svg",
        badge: "/brand/ecp-mark-mono.svg",
        image: payload.imageUrl ?? "",
        tag: payload.tag ?? payload.notificationId ?? "ecom-partner-notif",
        notificationId: payload.notificationId ?? "",
      },
      android: {
        priority: "high",
      },
      webpush: {
        headers: {
          Urgency: "high",
          TTL: "86400",
        },
        fcmOptions: {
          link: payload.link ?? "/",
        },
      },
    });

    const invalidTokens: string[] = [];
    const errors: string[] = [];

    response.responses.forEach((res, idx) => {
      if (!res.success && res.error) {
        const code = res.error.code ?? "unknown";
        if (INVALID_TOKEN_ERROR_CODES.has(code)) {
          invalidTokens.push(payload.tokens[idx]);
        }
        errors.push(`${code}: ${res.error.message}`);
      }
    });

    return {
      configured: true,
      successCount: response.successCount,
      failureCount: response.failureCount,
      invalidTokens,
      errors,
    };
  } catch (err) {
    return {
      configured: true,
      successCount: 0,
      failureCount: payload.tokens.length,
      invalidTokens: [],
      errors: [err instanceof Error ? err.message : "Firebase sendEachForMulticast error"],
    };
  }
}
