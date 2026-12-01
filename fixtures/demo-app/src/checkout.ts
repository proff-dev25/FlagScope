import { checkFlag, isEnabled } from "./flags";

interface User {
  id: string;
  betaTester: boolean;
}

/**
 * Checkout eligibility gate.
 *
 * Debt on purpose (two plantings): `new-checkout-flow` is checked here and
 * declared nowhere (ghost flag), and the two different flag checks below sit
 * nested within one window (flag-in-flag).
 */
export function canUserCheckout(user: User): boolean {
  if (isEnabled("new-checkout-flow")) {
    if (checkFlag("checkout-v3-permissions")) {
      return true;
    }
  }
  return user.betaTester;
}
