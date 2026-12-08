import { Suspense } from "react";
import type { Metadata } from "next";
import { RegisterForm } from "./register-form";
import { AuthSplitShell } from "@/components/auth/auth-split-shell";
import { getAuthPagesDesign, getDeliveryPartnersConfig, getPlatformBranding } from "@/modules/branding/service";
import type { AuthPagesDesign } from "@/modules/branding/defaults";
import { getServerLocale } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Créer un compte partenaire" };

export default async function RegisterPage() {
  const [authDesign, platformBranding, deliveryPartnersConfig, locale] = await Promise.all([
    getAuthPagesDesign(),
    getPlatformBranding(),
    getDeliveryPartnersConfig(),
    getServerLocale(),
  ]);

  const localizedAuthDesign: AuthPagesDesign = {
    ...authDesign,
    content: {
      [locale]: authDesign.content[locale],
    } as AuthPagesDesign["content"],
  };

  return (
    <AuthSplitShell
      pageType="register"
      authDesign={localizedAuthDesign}
      deliveryPartnersConfig={deliveryPartnersConfig}
      branding={{
        name: platformBranding.platformName,
        tagline: platformBranding.platformTagline,
        logoLight: platformBranding.logoLightUrl,
        logoDark: platformBranding.logoDarkUrl,
        logoMark: platformBranding.logoMarkUrl,
        faviconUrl: platformBranding.faviconUrl || "/brand/app-icon.svg",
        primaryColor: authDesign.colors.primaryColor,
        accentColor: authDesign.colors.accentColor,
        sidebarBg: "#0B1220",
        borderRadius: "10px",
        isPartner: false,
        isCustom: false,
      }}
    >
      <div className="animate-fade-up w-full">
        <Suspense>
          <RegisterForm authDesign={localizedAuthDesign} />
        </Suspense>
      </div>
    </AuthSplitShell>
  );
}
