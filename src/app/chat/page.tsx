import type { Metadata } from "next";
import { requireSession } from "@/lib/rbac";
import { isAdminRole } from "@/lib/roles";
import { countUnread } from "@/modules/notifications/queries";
import { resolveBrandingContext } from "@/modules/branding/service";
import { AppShell } from "@/components/layout/app-shell";
import { ChatWorkspace } from "@/components/chat/chat-workspace";

export const metadata: Metadata = { title: "Chat · EcomPartner" };
export const dynamic = "force-dynamic";

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const user = await requireSession(["SUPER_ADMIN", "ADMIN", "PARTNER"]);
  const sp = await searchParams;
  const initialConversationId = typeof sp.c === "string" ? sp.c : null;
  const isAdmin = isAdminRole(user.role);

  const [unreadCount, branding] = await Promise.all([
    countUnread(user.id),
    resolveBrandingContext({
      scope: isAdmin ? "admin" : "partenaire",
      partnerId: user.partnerId ?? null,
    }),
  ]);

  return (
    <AppShell
      scope={isAdmin ? "admin" : "partenaire"}
      isSuperAdmin={user.role === "SUPER_ADMIN"}
      unreadCount={unreadCount}
      branding={branding}
      user={{
        firstName: user.firstName,
        lastName: user.lastName,
        role:
          user.role === "SUPER_ADMIN"
            ? "Super Admin"
            : user.role === "ADMIN"
              ? "Admin / Ops"
              : "Partenaire",
      }}
    >
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Chat EcomPartner</h1>
          <p className="text-sm text-muted-foreground">
            Messagerie directe Admin ↔ Partenaires, Groupe Global et Groupes spécialisés.
          </p>
        </div>

        <ChatWorkspace initialConversationId={initialConversationId} />
      </div>
    </AppShell>
  );
}
