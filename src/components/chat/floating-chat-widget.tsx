"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { Maximize2, MessageSquare, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const ChatWorkspace = dynamic(
  () => import("./chat-workspace").then((m) => m.ChatWorkspace),
  { ssr: false },
);

/**
 * Floating Chat Widget for quick Admin & Partner access across the platform.
 * - Does NOT poll messages when closed or when the browser tab is hidden.
 * - Hidden on the full `/chat` route to avoid duplicate UI.
 */
export function FloatingChatWidget() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const isChatPage = pathname === "/chat";

  useEffect(() => {
    if (isChatPage || open) return;

    let cancelled = false;
    async function refreshUnread() {
      if (document.hidden || document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/chat/unread-count", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && typeof data.totalUnread === "number") {
          setUnreadCount(data.totalUnread);
        }
      } catch {
        // Ignore transient network errors
      }
    }

    refreshUnread();
    const timer = setInterval(refreshUnread, 45_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isChatPage, open]);

  if (isChatPage) return null;

  return (
    <div className="fixed bottom-20 end-4 z-40 lg:bottom-5 lg:end-5">
      {open ? (
        <div className="w-[92vw] max-w-2xl overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
          <div className="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <MessageSquare className="h-4 w-4 text-primary" />
              <span>Chat EcomPartner</span>
            </div>
            <div className="flex items-center gap-1">
              <Link
                href="/chat"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                title="Ouvrir en plein écran"
                onClick={() => setOpen(false)}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </Link>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() => setOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <ChatWorkspace
            compact
            isOpen={open}
            onUnreadChange={setUnreadCount}
          />
        </div>
      ) : (
        <Button
          type="button"
          size="lg"
          className="relative h-12 rounded-full px-4 shadow-lg"
          onClick={() => setOpen(true)}
        >
          <MessageSquare className="me-2 h-5 w-5" />
          <span className="text-sm font-medium">Chat</span>
          {unreadCount > 0 && (
            <Badge
              variant="destructive"
              className="ms-2 rounded-full px-1.5 py-0.5 text-[10px]"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </Badge>
          )}
        </Button>
      )}
    </div>
  );
}
