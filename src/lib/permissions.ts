import { redirect } from "next/navigation";
import type { Prisma, PrismaClient, Role } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/rbac";
import { getSetting } from "@/modules/settings/service";
import { SETTING_KEYS } from "@/modules/settings/defaults";
import {
  PERMISSIONS,
  PERMISSION_METADATA,
  type Permission,
  type PermissionCategory,
} from "./permissions-shared";

export {
  PERMISSIONS,
  PERMISSION_METADATA,
  type Permission,
  type PermissionCategory,
};

export type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * Explicit role-based default permission policy.
 * - SUPER_ADMIN receives all management permissions by default.
 * - ADMIN receives baseline operational permissions; custom grants are configured per-user.
 * - PARTNER has no admin capabilities.
 */
export const ROLE_DEFAULT_PERMISSIONS: Record<Role, readonly Permission[]> = {
  SUPER_ADMIN: Object.values(PERMISSIONS),
  ADMIN: [
    PERMISSIONS.VIEW_PARTNERS,
    PERMISSIONS.VIEW_PRODUCTS,
    PERMISSIONS.VIEW_ORDERS,
    PERMISSIONS.VIEW_STOCKS,
    PERMISSIONS.MANAGE_PARTNER_BRANDING,
    PERMISSIONS.VIEW_PRODUCT_SUGGESTIONS,
    PERMISSIONS.MANAGE_PRODUCT_SUGGESTIONS,
    PERMISSIONS.VIEW_CONFIRMATION_SERVICE,
  ],
  PARTNER: [],
  CONFIRMATION_AGENT: [],
};

/**
 * Resolves whether a user possesses a specific permission.
 * Evaluates:
 * 1. Super Admin role (always has all permissions).
 * 2. Explicit per-user administrative grants stored in SystemSetting (security.admin_permission_grants).
 * 3. Default role policy for ADMIN.
 */
export async function hasPermission(
  user: { id: string; role: Role },
  permission: Permission,
  db: DbClient = prisma,
): Promise<boolean> {
  // 1. Super Admin always has full access
  if (user.role === "SUPER_ADMIN") {
    return true;
  }

  // 2. Only active ADMINs can receive delegated administrative permissions
  if (user.role !== "ADMIN") {
    return false;
  }

  // 3. Explicit per-user grants from settings
  try {
    const grants = await getSetting<Record<string, string[]>>(
      SETTING_KEYS.ADMIN_PERMISSION_GRANTS as never,
      db,
    );
    const userGrants = grants?.[user.id];
    if (Array.isArray(userGrants)) {
      return userGrants.includes(permission);
    }
  } catch {
    // Setting read failure fallback to role defaults
  }

  // 4. Default baseline role policy for ADMIN
  return ROLE_DEFAULT_PERMISSIONS.ADMIN.includes(permission);
}

export class PermissionError extends Error {
  constructor(permission: Permission) {
    super(`Action non autorisée : permission ${permission} requise.`);
    this.name = "PermissionError";
  }
}

/**
 * Server-side gatekeeper: authenticates user and enforces the required permission.
 * Throws PermissionError if user lacks permission.
 */
export async function requirePermission(
  permission: Permission,
  db: DbClient = prisma,
): Promise<SessionUser> {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const user = session.user as SessionUser;

  const allowed = await hasPermission(user, permission, db);
  if (!allowed) {
    throw new PermissionError(permission);
  }

  return user;
}
