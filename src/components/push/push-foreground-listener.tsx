"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { subscribeForegroundMessages } from "@/modules/push/firebase-client";

/**
 * Listens for foreground FCM messages while the app tab is open and focused.
 * Renders an in-app toast with a deep-link action button instead of a duplicate
 * OS notification.
 */
export function PushForegroundListener() {
  const router = useRouter();

  useEffect(() => {
    const unsubscribe = subscribeForegroundMessages((payload) => {
      const title = payload.data?.title || payload.notification?.title || "EcomPartner";
      const body = payload.data?.body || payload.notification?.body || "";
      const link = payload.data?.link || payload.fcmOptions?.link || "/";

      toast(title, {
        description: body,
        duration: 7000,
        action: link
          ? {
              label: "Ouvrir",
              onClick: () => router.push(link),
            }
          : undefined,
      });
    });

    return () => {
      unsubscribe();
    };
  }, [router]);

  return null;
}
