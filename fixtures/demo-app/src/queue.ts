/**
 * Background queue selection.
 *
 * Env-style flag: ENABLE_NEW_QUEUE normalizes to the `new-queue` flag key and
 * is declared in flags.json — the healthy path for env-driven flags.
 */
export function useNewQueue(): boolean {
  return process.env.ENABLE_NEW_QUEUE === "true";
}
