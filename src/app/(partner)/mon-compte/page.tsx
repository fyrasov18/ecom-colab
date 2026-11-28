import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/rbac";
import { listUserPushDevices } from "@/modules/push/queries";
import { getPartnerPushPreferences } from "@/modules/push/preferences";
import { listNotifications } from "@/modules/notifications/queries";
import { getUserAccount } from "@/modules/account/service";
import { AccountSettingsForm } from "@/components/account/account-settings-form";
import { PushOptInCard } from "@/components/push/push-opt-in-card";
import { PartnerPushSettings } from "@/components/push/partner-push-settings";
import { sendTestPushPartnerAction } from "@/app/(admin)/parametres/notifications/actions";

export const metadata: Metadata = { title: "Paramètres du compte" };
export const dynamic = "force-dynamic";

export default async function PartnerAccountSettingsPage() {
  const user = await requireSession(["PARTNER"]);
  const [account, devices, prefs, notifPage] = await Promise.all([
    getUserAccount(user.id),
    listUserPushDevices(user.id),
    getPartnerPushPreferences(user.id),
    listNotifications(user.id, { page: 1, pageSize: 8 }),
  ]);
  if (!account) notFound();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Paramètres du compte</h1>
        <p className="text-sm text-muted-foreground">
          Gérez vos informations personnelles, vos préférences de notifications et la sécurité de votre compte partenaire.
        </p>
      </div>

      <AccountSettingsForm user={account} />

      <PushOptInCard
        initialDevices={devices.map((d) => ({
          id: d.id,
          deviceType: d.deviceType,
          browser: d.browser,
          isActive: d.isActive,
          createdAt: d.createdAt.toISOString(),
          lastSeenAt: d.lastSeenAt.toISOString(),
        }))}
        onSendTest={sendTestPushPartnerAction}
        title="Notifications Push mobiles"
        description="Recevez vos statuts de commandes, commissions et annonces directement sur votre smartphone."
      />

      <PartnerPushSettings
        initialPrefs={prefs}
        recentNotifications={notifPage.items.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          link: n.link,
          readAt: n.readAt?.toISOString() ?? null,
          createdAt: n.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
