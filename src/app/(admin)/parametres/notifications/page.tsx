import type { Metadata } from "next";
import { requireSession } from "@/lib/rbac";
import { hasPermission } from "@/lib/permissions";
import {
  listAllPushDevicesAdmin,
  listPushNotificationHistoryAdmin,
  listUserPushDevices,
} from "@/modules/push/queries";
import { getFirebaseAdminDiagnostics } from "@/modules/push/firebase-admin";
import { getPushSettingsSnapshot } from "@/modules/push/preferences";
import { PushSettingsClient } from "./push-settings-client";

export const metadata: Metadata = { title: "Notifications Push · Paramètres" };
export const dynamic = "force-dynamic";

export default async function AdminPushSettingsPage() {
  const user = await requireSession(["SUPER_ADMIN", "ADMIN"]);
  const canManage = await hasPermission(user, "MANAGE_SETTINGS");

  const [settings, myDevicesRaw, allDevicesRaw, historyRaw] = await Promise.all([
    getPushSettingsSnapshot(),
    listUserPushDevices(user.id),
    listAllPushDevicesAdmin(100),
    listPushNotificationHistoryAdmin(60),
  ]);

  const adminDiag = getFirebaseAdminDiagnostics();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Notifications Push (FCM)</h1>
        <p className="text-sm text-muted-foreground">
          Configurez les alertes mobiles en temps réel, gérez les appareils enregistrés et consultez l&apos;historique de livraison.
        </p>
      </div>

      <PushSettingsClient
        canManage={canManage}
        adminDiag={adminDiag}
        initialSettings={settings}
        myDevices={myDevicesRaw.map((d) => ({
          id: d.id,
          deviceType: d.deviceType,
          browser: d.browser,
          isActive: d.isActive,
          createdAt: d.createdAt.toISOString(),
          lastSeenAt: d.lastSeenAt.toISOString(),
        }))}
        allDevices={allDevicesRaw.map((d) => ({
          id: d.id,
          userId: d.userId,
          userName: `${d.user.firstName} ${d.user.lastName}`.trim() || d.user.email,
          userEmail: d.user.email,
          userRole: d.user.role,
          deviceType: d.deviceType,
          browser: d.browser,
          isActive: d.isActive,
          createdAt: d.createdAt.toISOString(),
          lastSeenAt: d.lastSeenAt.toISOString(),
        }))}
        history={historyRaw.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          type: n.type,
          eventType: n.eventType,
          recipientName: `${n.user.firstName} ${n.user.lastName}`.trim() || n.user.email,
          recipientEmail: n.user.email,
          deliveryStatus: n.deliveryStatus,
          deliveryError: n.deliveryError,
          isRead: Boolean(n.readAt),
          relatedEntityType: n.relatedEntityType,
          relatedEntityId: n.relatedEntityId,
          link: n.link,
          createdAt: n.createdAt.toISOString(),
          sentAt: n.sentAt ? n.sentAt.toISOString() : null,
        }))}
      />
    </div>
  );
}
