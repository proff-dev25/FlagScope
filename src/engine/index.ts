import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { walk } from "./walk";
import { isUsageFile, scanUsage } from "./scanners/usage";
import { isDeclarationFile, scanDeclarations } from "./scanners/declarations";
import { applyRules } from "./rules";
import { getVersion } from "./reporter";
import type { FlagDeclaration, FlagScopeReport, MatrixRow } from "./types";

/**
 * Golden counts for the bundled demo fixture (fixtures/demo-app).
 * `flagscope demo` verifies the engine still produces exactly this report —
 * docs/DOCS.md and README.md document the same numbers.
 */
export const DEMO_GOLDEN = {
  findings: 6,
  flags: 8,
  bySeverity: { critical: 0, high: 1, medium: 3, low: 1, info: 1 },
  byCode: { F001: 1, F002: 1, F003: 1, F004: 1, F005: 1, F006: 1 },
} as const;

function firstDefined<T>(vals: Array<T | undefined>): T | undefined {
  return vals.find((v) => v !== undefined);
}

/**
 * scan(dir) → FlagScopeReport
 * Orchestrates: walk → scanners → rules → lifecycle matrix → stats.
 * Deterministic: same input directory ⇒ same flags, findings, ids and order.
 * (meta.generatedAt is the only wall-clock field, by design.)
 */
export function scan(dirInput: string): FlagScopeReport {
  const dir = resolve(dirInput);
  if (!existsSync(dir)) throw new Error(`scan target does not exist: ${dir}`);
  const st = statSync(dir);
  if (!st.isDirectory()) throw new Error(`scan target is not a directory: ${dir}`);

  const files = walk(dir);

  const usage = scanUsage(files);
  const declScan = scanDeclarations(files);

  const declarationsByFlag = new Map<string, FlagDeclaration[]>();
  for (const d of declScan.declarations) {
    const arr = declarationsByFlag.get(d.flag) ?? [];
    arr.push(d);
    declarationsByFlag.set(d.flag, arr);
  }

  const { findings, nestedFlags } = applyRules({
    usages: usage.usages,
    declarations: declarationsByFlag,
    occurrencesByFile: usage.occurrencesByFile,
  });

  const findingIdsByFlag = new Map<string, string[]>();
  for (const f of findings) {
    if (!f.flag) continue;
    const arr = findingIdsByFlag.get(f.flag) ?? [];
    arr.push(f.id);
    findingIdsByFlag.set(f.flag, arr);
  }

  const allFlags = [...new Set([...usage.usages.keys(), ...declarationsByFlag.keys()])].sort();
  const flags: MatrixRow[] = allFlags.map((flag) => {
    const usages = usage.usages.get(flag) ?? [];
    const decls = [...(declarationsByFlag.get(flag) ?? [])].sort((a, b) =>
      a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
    );
    const owner = firstDefined(decls.map((d) => d.owner));
    const description = firstDefined(decls.map((d) => d.description));
    const expiresAt = firstDefined(decls.map((d) => d.expiresAt));
    const declaredDefault = firstDefined(decls.map((d) => d.default));
    return {
      flag,
      used: usages.length > 0,
      usedIn: [...new Set(usages.map((u) => `${u.file}:${u.line}`))].sort(),
      declared: decls.length > 0,
      declaredIn: [...new Set(decls.map((d) => `${d.file}:${d.line}`))].sort(),
      sources: [...new Set(decls.map((d) => d.source))].sort(),
      ...(owner !== undefined ? { owner } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
      ...(declaredDefault !== undefined ? { default: declaredDefault } : {}),
      ...(firstDefined(usages.map((u) => u.defaultArg)) !== undefined
        ? { codeDefault: firstDefined(usages.map((u) => u.defaultArg)) as boolean }
        : {}),
      hasOwner: owner !== undefined,
      hasDescription: description !== undefined,
      hasExpiry: expiresAt !== undefined,
      defaultKnown: declaredDefault !== undefined,
      findings: [...(findingIdsByFlag.get(flag) ?? []), ...(nestedFlags.get(flag) ?? [])].sort(),
    };
  });

  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  const byCode: Record<string, number> = {};
  for (const f of findings) {
    bySeverity[f.severity] += 1;
    byCode[f.code] = (byCode[f.code] ?? 0) + 1;
  }

  const filesScanned = new Set([...usage.filesRead, ...declScan.filesRead]).size;

  return {
    meta: {
      tool: "flagscope",
      version: getVersion(),
      generatedAt: new Date().toISOString(),
      dir,
      filesScanned,
    },
    flags,
    findings,
    stats: { total: findings.length, bySeverity, byCode },
  };
}

export { isUsageFile, isDeclarationFile };
