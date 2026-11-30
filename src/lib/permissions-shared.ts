/**
 * Client-safe granular application permissions, categories, and metadata.
 * IMPORTANT: Do NOT import server-only modules (auth, prisma, next/navigation, settings/service) here.
 */

export const PERMISSIONS = {
  // Existing financial & branding permissions
  MANAGE_CONTRIBUTION_SETTINGS: "MANAGE_CONTRIBUTION_SETTINGS",
  MANAGE_PLATFORM_BRANDING: "MANAGE_PLATFORM_BRANDING",
  MANAGE_PARTNER_BRANDING: "MANAGE_PARTNER_BRANDING",

  // Granular module permissions
  VIEW_PARTNERS: "VIEW_PARTNERS",
  MANAGE_PARTNERS: "MANAGE_PARTNERS",
  VIEW_PRODUCTS: "VIEW_PRODUCTS",
  MANAGE_PRODUCTS: "MANAGE_PRODUCTS",
  ASSIGN_PRODUCTS: "ASSIGN_PRODUCTS",
  VIEW_PRODUCT_SUGGESTIONS: "VIEW_PRODUCT_SUGGESTIONS",
  MANAGE_PRODUCT_SUGGESTIONS: "MANAGE_PRODUCT_SUGGESTIONS",
  VIEW_STOCKS: "VIEW_STOCKS",
  VIEW_ORDERS: "VIEW_ORDERS",
  MANAGE_ORDERS: "MANAGE_ORDERS",
  VIEW_CONFIRMATION_SERVICE: "VIEW_CONFIRMATION_SERVICE",
  MANAGE_CONFIRMATION_SERVICE: "MANAGE_CONFIRMATION_SERVICE",
  VIEW_COMMISSIONS: "VIEW_COMMISSIONS",
  MANAGE_FINANCE: "MANAGE_FINANCE",
  VIEW_ANALYTICS: "VIEW_ANALYTICS",
  MANAGE_SETTINGS: "MANAGE_SETTINGS",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export type PermissionCategory =
  | "Partenaires"
  | "Catalogue"
  | "Commandes & Logistique"
  | "Finance"
  | "Statistiques"
  | "Configuration";

export const PERMISSION_METADATA: Record<
  Permission,
  { label: string; description: string; category: PermissionCategory }
> = {
  VIEW_PARTNERS: {
    category: "Partenaires",
    label: "Consulter les partenaires",
    description: "Accès à la liste des partenaires et aux profils détaillés.",
  },
  MANAGE_PARTNERS: {
    category: "Partenaires",
    label: "Gérer les partenaires",
    description: "Validation, suspension et modification du statut des partenaires.",
  },
  VIEW_PRODUCTS: {
    category: "Catalogue",
    label: "Consulter les produits",
    description: "Accès au catalogue produits, catégories et fiches détaillées.",
  },
  MANAGE_PRODUCTS: {
    category: "Catalogue",
    label: "Ajouter et modifier les produits",
    description: "Création de produits, modification des tarifs, images et argumentaires.",
  },
  ASSIGN_PRODUCTS: {
    category: "Catalogue",
    label: "Assigner des produits",
    description: "Assignation de produits du catalogue aux partenaires.",
  },
  VIEW_PRODUCT_SUGGESTIONS: {
    category: "Catalogue",
    label: "Consulter les suggestions de produits",
    description: "Accès à la liste des suggestions de produits soumises par les partenaires.",
  },
  MANAGE_PRODUCT_SUGGESTIONS: {
    category: "Catalogue",
    label: "Gérer les suggestions de produits",
    description: "Examen, acceptation, refus et conversion des suggestions en produits officiels.",
  },
  VIEW_STOCKS: {
    category: "Catalogue",
    label: "Consulter les stocks",
    description: "Visualisation des niveaux de stock et alertes de seuil.",
  },
  VIEW_ORDERS: {
    category: "Commandes & Logistique",
    label: "Consulter les commandes",
    description: "Accès au listing global des commandes et aux détails clients.",
  },
  MANAGE_ORDERS: {
    category: "Commandes & Logistique",
    label: "Gérer commandes & expéditions",
    description: "Traitement des statuts de commande, colisage et logistique.",
  },
  VIEW_CONFIRMATION_SERVICE: {
    category: "Commandes & Logistique",
    label: "Consulter le service de confirmation",
    description: "Accès aux commandes du service de confirmation et aux performances des agents.",
  },
  MANAGE_CONFIRMATION_SERVICE: {
    category: "Commandes & Logistique",
    label: "Gérer le service de confirmation",
    description: "Gestion des agents de confirmation, réassignations, paiements et ajustements.",
  },
  VIEW_COMMISSIONS: {
    category: "Finance",
    label: "Consulter les commissions",
    description: "Visualisation des gains générés par les commandes partenaires.",
  },
  MANAGE_FINANCE: {
    category: "Finance",
    label: "Gérer paiements & règlements",
    description: "Traitement des retraits, règlements et clôtures financières.",
  },
  MANAGE_CONTRIBUTION_SETTINGS: {
    category: "Finance",
    label: "Règles financières & commissions",
    description: "Surcharges de commission et paramétrage du moteur de contribution.",
  },
  VIEW_ANALYTICS: {
    category: "Statistiques",
    label: "Accéder aux statistiques",
    description: "Visualisation des tableaux de bord analytiques et performances.",
  },
  MANAGE_SETTINGS: {
    category: "Configuration",
    label: "Gérer les paramètres globaux",
    description: "Accès à la configuration générale de la plateforme.",
  },
  MANAGE_PLATFORM_BRANDING: {
    category: "Configuration",
    label: "Design de la plateforme",
    description: "Gestion des logos, thèmes et personnalisation visuelle générale.",
  },
  MANAGE_PARTNER_BRANDING: {
    category: "Configuration",
    label: "Marque & identité partenaire",
    description: "Gestion des personnalisations de marque pour les partenaires.",
  },
};
