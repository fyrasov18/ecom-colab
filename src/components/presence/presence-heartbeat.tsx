"use client";

import { useEffect } from "react";

const HEARTBEAT_INTERVAL_MS = 60_000;

/**
 * Sends a lightweight presence heartbeat on mount, every 60s while the tab
 * is visible, and a final beacon on `pagehide`.
 */
export function PresenceHeartbeat() {
  useEffect(() => {
    function sendBeat() {
      void fetch("/api/presence/heartbeat", {
        method: "POST",
        keepalive: true,
      }).catch(() => {});
    }

    sendBeat();

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        sendBeat();
      }
    }, HEARTBEAT_INTERVAL_MS);

    function handlePageHide() {
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        navigator.sendBeacon("/api/presence/heartbeat");
      }
    }

    window.addEventListener("pagehide", handlePageHide);
    return () => {
      clearInterval(interval);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  return null;
}
