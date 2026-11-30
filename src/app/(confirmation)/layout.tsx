import { requireSession } from "@/lib/rbac";
import { countUnread } from "@/modules/notifications/queries";
import { AppShell } from "@/components/layout/app-shell";
import { resolveBrandingContext } from "@/modules/branding/service";

export default async function ConfirmationLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireSession(["CONFIRMATION_AGENT"]);
  const [unreadCount, branding] = await Promise.all([
    countUnread(user.id),
    resolveBrandingContext({ scope: "admin" }),
  ]);

  return (
    <AppShell
      scope="confirmation"
      unreadCount={unreadCount}
      branding={branding}
      user={{
        firstName: user.firstName,
        lastName: user.lastName,
        role: "Confirmatrice",
      }}
    >
      {children}
    </AppShell>
  );
}
