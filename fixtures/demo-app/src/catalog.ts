import { ldClient } from "./flags";

/**
 * Instant search rollout.
 *
 * Healthy: a LaunchDarkly-style call whose fallback matches the declared
 * default (false), with owner and expiry set — no debt here.
 */
export function instantSearchOn(): boolean {
  return ldClient.variation("instant-search", false);
}
