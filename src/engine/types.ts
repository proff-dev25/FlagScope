/**
 * FlagScope — shared types for the scanning engine.
 * Everything the scanners, rules, reporter, CLI and server exchange lives here.
 */

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export const SEVERITY_ORDER: readonly Severity[] = ["critical", "high", "medium", "low", "info"] as const;

/** Lower rank = worse severity. Deterministic ordering helper. */
export function severityRank(sev: Severity): number {
  return SEVERITY_ORDER.indexOf(sev);
}

export function isSeverity(v: string): v is Severity {
  return (SEVERITY_ORDER as readonly string[]).includes(v);
}

/** The call shapes FlagScope recognizes as feature-flag checks. */
export type UsageCall =
  | "isEnabled"
  | "isFeatureEnabled"
  | "checkFlag"
  | "featureEnabled"
  | "featureFlag"
  | "getBoolean"
  | "variation"
  | "env";

/** Where a declaration was found. */
export type DeclSource =
  | "flags.json"
  | "feature-flags.json"
  | "flags.config.json"
  | "flags-dir"
  | "ts-literal";

export interface FlagUsage {
  flag: string;
  /** Path relative to the scanned root (posix separators). */
  file: string;
  line: number;
  call: UsageCall;
  /** Explicit code-side fallback (2nd argument) when it is a boolean literal. */
  defaultArg?: boolean;
}

export interface FlagDeclaration {
  flag: string;
  source: DeclSource;
  /** Path relative to the scanned root (posix separators). */
  file: string;
  line: number;
  description?: string;
  owner?: string;
  createdAt?: string;
  /** Normalized from expiresAt / toggleAt. */
  expiresAt?: string;
  /** Normalized from default / initial / enabled (boolean or {enabled}/{initial}). */
  default?: boolean;
}

export interface Finding {
  /** Stable id, e.g. "F001:new-checkout-flow:src/checkout.ts:11" */
  id: string;
  code: string;
  severity: Severity;
  title: string;
  message: string;
  fix: string;
  flag?: string;
  file?: string;
  line?: number;
}

/** One row of the lifecycle matrix — a flag × its lifecycle columns. */
export interface MatrixRow {
  flag: string;
  used: boolean;
  usedIn: string[];
  declared: boolean;
  declaredIn: string[];
  sources: string[];
  owner?: string;
  description?: string;
  expiresAt?: string;
  /** Declared default, when known. */
  default?: boolean;
  /** First explicit code-side default seen in a call site, when any. */
  codeDefault?: boolean;
  hasOwner: boolean;
  hasDescription: boolean;
  hasExpiry: boolean;
  defaultKnown: boolean;
  /** ids of findings attached to this flag */
  findings: string[];
}

export interface FlagScopeReport {
  meta: {
    tool: "flagscope";
    version: string;
    generatedAt: string;
    dir: string;
    filesScanned: number;
  };
  flags: MatrixRow[];
  findings: Finding[];
  stats: {
    total: number;
    bySeverity: { critical: number; high: number; medium: number; low: number; info: number };
    byCode: Record<string, number>;
  };
}

// ── v0.2.0: hygiene score (src/engine/score.ts, GET /api/score) ─────────────

export interface ScoreDeduction {
  code?: string;
  reason: string;
  count: number;
  weight: number;
  total: number;
}

export interface FlagScopeScore {
  meta: { tool: "flagscope"; version: string; generatedAt: string; dir: string };
  /** 0..100 */
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  /** Sorted by total desc, then code asc. */
  deductions: ScoreDeduction[];
  breakdown: {
    flags: number;
    findings: number;
    owned: number;
    withExpiry: number;
    withDescription: number;
    ghost: number;
    stale: number;
  };
}

// ── v0.2.0: cleanup plan (src/engine/cleanup.ts, GET /api/cleanup) ──────────

export interface CleanupGroup {
  code: string;
  label: string;
  count: number;
}

export interface CleanupPlan {
  meta: { tool: "flagscope"; version: string; generatedAt: string; dir: string };
  file: "flag-cleanup-plan.md";
  groups: CleanupGroup[];
  markdown: string;
}
