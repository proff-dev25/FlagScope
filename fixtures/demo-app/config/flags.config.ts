/**
 * Feature-flag declarations (typed config).
 *
 * FlagScope reads the `featureFlags` object literal here alongside JSON
 * declaration files such as flags.json. The literal below plants the zombie
 * name and the default-drift pair on purpose — see docs/DOCS.md for the
 * golden finding counts this fixture must produce.
 */
export const featureFlags = {
  "checkout-v3-permissions": {
    description: "Permission gate for the v3 checkout funnel",
    owner: "checkout-squad",
    expiresAt: "2026-04-15",
    default: false,
  },
  "recommendations-sidebar": {
    description: "Product recommendations rail in the sidebar",
    owner: "growth",
    expiresAt: "2026-05-01",
    default: true,
  },
  checkout_redesign_2023_test: {
    description: "A/B test for the 2023 checkout redesign — long overdue for cleanup",
    owner: "checkout-squad",
    expiresAt: "2024-12-31",
    default: false,
  },
} as const;
