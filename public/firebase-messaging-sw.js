/* eslint-disable no-restricted-globals */
/**
 * EcomPartner Service Worker for Firebase Cloud Messaging & Web Push.
 * Handles background push notifications, deduplication via tag, and deep-link clicks.
 * Compatible with Android Chrome, Desktop Chrome/Edge, and iOS 16.4+ installed PWAs.
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {
      data: {
        title: "EcomPartner",
        body: event.data.text(),
      },
    };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};

  const title = data.title || notif.title || "EcomPartner";
  const body = data.body || notif.body || "Nouvelle notification sur votre espace EcomPartner.";
  const icon = data.icon || notif.icon || "/brand/app-icon.svg";
  const badge = data.badge || "/brand/ecp-mark-mono.svg";
  const link = data.link || data.url || (payload.fcmOptions && payload.fcmOptions.link) || "/";
  const tag = data.tag || data.notificationId || payload.fcmMessageId || "ecom-partner-notif";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        // Avoid duplicate notifications when an active, focused tab is already
        // handling the foreground FCM `onMessage` listener.
        const hasFocusedClient = clientList.some(
          (client) => client.visibilityState === "visible" && "focus" in client,
        );
        if (hasFocusedClient && data.suppressWhenFocused !== "false") {
          return undefined;
        }

        return self.registration.showNotification(title, {
          body,
          icon,
          badge,
          image: data.image || undefined,
          tag,
          renotify: false,
          requireInteraction: data.requireInteraction === "true",
          data: {
            url: link,
            notificationId: data.notificationId || null,
          },
        });
      }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const rawUrl = (event.notification.data && event.notification.data.url) || "/";
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.startsWith(self.location.origin) && "focus" in client) {
            if ("navigate" in client) {
              return client.navigate(targetUrl).then((navigated) => (navigated ? navigated.focus() : client.focus()));
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }),
  );
});
