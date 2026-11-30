import { requireSession } from "@/lib/rbac";
import { countUnread, listNotifications } from "@/modules/notifications/queries";
import { NotificationFeed } from "@/components/notifications/notification-feed";

export const dynamic = "force-dynamic";

export default async function ConfirmationNotificationsPage() {
  const user = await requireSession(["CONFIRMATION_AGENT"]);
  const [{ items }, unread] = await Promise.all([
    listNotifications(user.id, { pageSize: 50 }),
    countUnread(user.id),
  ]);

  const serialized = items.map((n) => ({
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    link: n.link,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
        <p className="text-sm text-muted-foreground">
          Alertes de nouvelles commandes à confirmer.
        </p>
      </div>
      <NotificationFeed
        items={serialized}
        now={new Date().toISOString()}
        unread={unread}
      />
    </div>
  );
}
