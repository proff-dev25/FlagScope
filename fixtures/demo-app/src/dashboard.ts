import { isEnabled } from "./flags";

/**
 * Beta analytics dashboard.
 *
 * Debt on purpose: declared without an owner and without an expiry date —
 * nobody is accountable for removing it.
 */
export function showBetaDashboard(): boolean {
  return isEnabled("beta-dashboard");
}
