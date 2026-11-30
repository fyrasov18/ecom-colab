import type { Role } from "@prisma/client";

/** Pure role helpers — safe to import from middleware (no Prisma). */

export const ADMIN_ROLES: Role[] = ["SUPER_ADMIN", "ADMIN"];
export const ALL_ROLES: Role[] = ["SUPER_ADMIN", "ADMIN", "PARTNER", "CONFIRMATION_AGENT"];

export const ROLE_HOME: Record<Role, string> = {
  SUPER_ADMIN: "/dashboard",
  ADMIN: "/dashboard",
  PARTNER: "/tableau-de-bord",
  CONFIRMATION_AGENT: "/confirmation",
};

export function isAdminRole(role: Role): boolean {
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

export function isConfirmationAgentRole(role: Role): boolean {
  return role === "CONFIRMATION_AGENT";
}

/** Route prefixes reserved for admin/operations. */
export const ADMIN_PREFIXES = [
  "/dashboard",
  "/commandes",
  "/produits",
  "/partenaires",
  "/clients",
  "/logistique",
  "/finance",
  "/performances",
  "/marketing",
  "/annonces",
  "/notifications",
  "/parametres",
  "/audit",
  "/confirmation-service",
] as const;

/** Route prefixes reserved for partners. */
export const PARTNER_PREFIXES = [
  "/tableau-de-bord",
  "/catalogue",
  "/nouvelle-commande",
  "/mes-commandes",
  "/mes-performances",
  "/portefeuille",
  "/mes-notifications",
] as const;

/** Route prefixes reserved for confirmation agents (Confirmatrice). */
export const CONFIRMATION_PREFIXES = [
  "/confirmation",
] as const;

export function matchPrefix(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => path === p || path.startsWith(`${p}/`));
}
