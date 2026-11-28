import type { Metadata } from "next";
import { requireSession } from "@/lib/rbac";
import { PERMISSIONS, requirePermission } from "@/lib/permissions";
import { listPartnerOptions } from "@/modules/partners/service";
import { listPerformanceLevels } from "@/modules/finance/performance-service";
import { BroadcastClient } from "./broadcast-client";

export const metadata: Metadata = { title: "Envoyer une annonce · Notifications" };
export const dynamic = "force-dynamic";

export default async function SendAnnouncementPage() {
  await requireSession(["SUPER_ADMIN", "ADMIN"]);
  await requirePermission(PERMISSIONS.MANAGE_SETTINGS);

  const [partners, levels] = await Promise.all([
    listPartnerOptions(),
    listPerformanceLevels({ includeInactive: false }),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Envoyer une annonce Push aux partenaires
        </h1>
        <p className="text-sm text-muted-foreground">
          Ciblez tous les partenaires, une sélection, ou un niveau de performance avec aperçu et confirmation.
        </p>
      </div>

      <BroadcastClient
        partners={partners.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          code: p.code,
        }))}
        levels={levels.map((l) => ({
          id: l.id,
          name: l.name,
        }))}
      />
    </div>
  );
}
