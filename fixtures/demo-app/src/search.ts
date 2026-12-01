import { isEnabled } from "./flags";

/**
 * Sidebar recommendations toggle.
 *
 * Debt on purpose: the code-side fallback (false) contradicts the declared
 * default (true) — two sources of truth for the same switch.
 */
export function showRecommendationsSidebar(): boolean {
  return isEnabled("recommendations-sidebar", false);
}
