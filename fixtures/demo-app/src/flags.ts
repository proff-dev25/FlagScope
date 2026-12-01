/**
 * Minimal stand-ins for the flag client this demo app would import from a
 * provider SDK. FlagScope only reads call sites — it never runs this code.
 */
export declare function isEnabled(flag: string, fallback?: boolean): boolean;
export declare function checkFlag(flag: string, fallback?: boolean): boolean;
export declare const flags: {
  getBoolean(flag: string, options?: { default?: boolean }): boolean;
};
export declare const ldClient: {
  variation(flag: string, fallback?: boolean): boolean;
};
