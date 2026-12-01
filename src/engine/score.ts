import { getVersion } from "./reporter";
import type { FlagScopeReport, FlagScopeScore, ScoreDeduction } from "./types";

/**
 * Hygiene score (v0.2.0) — one deterministic 0..100 number for trend tracking.
 * Start at 100; every finding code present subtracts weight × count.
 * Ghosts hurt most (F001 −12), zombie names least (F005 −3); unknown codes
 * default to weight 4. Clamped to 0..100. Grades: ≥90 A, ≥75 B, ≥60 C, ≥40 D, else F.
 */
const WEIGHTS: Record<string, number> = {
  F001: 12, // ghost flag — used in code, declared nowhere
  F002: 10, // stale flag — declared but never read
  F006: 6, // default drift — two sources of truth
  F003: 5, // unowned flag — no owner, no expiry
  F004: 4, // nested flags — untestable permutations
  F005: 3, // zombie-named flag
};

const DEFAULT_WEIGHT = 4;

const REASONS: Record<string, string> = {
  F001: "ghost flag — used in code but declared nowhere",
  F002: "stale flag — declared but never checked anywhere",
  F006: "default drift — code fallback differs from declared default",
  F003: "unowned flag — no owner and no expiry",
  F004: "nested flags — two checks in one window",
  F005: "zombie-named flag — permanent-looking debt",
};

function gradeFor(score: number): FlagScopeScore["grade"] {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
}

/** computeScore(report) → FlagScopeScore — pure over the report, deterministic ordering. */
export function computeScore(report: FlagScopeReport): FlagScopeScore {
  const byCode = report.stats.byCode;
  const deductions: ScoreDeduction[] = Object.keys(byCode)
    .sort()
    .map((code) => {
      const count = byCode[code] ?? 0;
      const weight = WEIGHTS[code] ?? DEFAULT_WEIGHT;
      return {
        code,
        reason: REASONS[code] ?? `unrecognized finding code ${code}`,
        count,
        weight,
        total: weight * count,
      };
    });
  deductions.sort((a, b) => {
    if (a.total !== b.total) return b.total - a.total;
    const ca = a.code ?? "";
    const cb = b.code ?? "";
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });
  const raw = 100 - deductions.reduce((sum, d) => sum + d.total, 0);
  const score = Math.min(100, Math.max(0, raw));
  return {
    meta: {
      tool: "flagscope",
      version: getVersion(),
      generatedAt: new Date().toISOString(),
      dir: report.meta.dir,
    },
    score,
    grade: gradeFor(score),
    deductions,
    breakdown: {
      flags: report.flags.length,
      findings: report.findings.length,
      owned: report.flags.filter((f) => f.hasOwner).length,
      withExpiry: report.flags.filter((f) => f.hasExpiry).length,
      withDescription: report.flags.filter((f) => f.hasDescription).length,
      ghost: byCode.F001 ?? 0,
      stale: byCode.F002 ?? 0,
    },
  };
}
