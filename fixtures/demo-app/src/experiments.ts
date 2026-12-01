import { flags } from "./flags";

/**
 * Experiment bucketing.
 *
 * Debt on purpose: the flag name is a zombie (2023 + test) that outlived its
 * experiment long ago but still routes traffic.
 */
export function checkoutExperimentBucket(): string {
  if (flags.getBoolean("checkout_redesign_2023_test")) {
    return "previous-bucket";
  }
  return "control";
}
