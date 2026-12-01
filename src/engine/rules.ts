import type { FlagDeclaration, FlagUsage, Finding } from "./types";
import type { FileOcc } from "./scanners/usage";

export interface RulesInput {
  usages: Map<string, FlagUsage[]>;
  declarations: Map<string, FlagDeclaration[]>;
  /** per-file flag-check occurrences (char index + line) for nesting windows */
  occurrencesByFile: Map<string, FileOcc[]>;
}

export interface RulesOutput {
  findings: Finding[];
  /** flag → nested-flag finding ids (F004 has no flag of its own) */
  nestedFlags: Map<string, string[]>;
}

/** F005 — zombie-named flags outlive their experiments. */
export const ZOMBIE_NAME_RE = /temp|tmp|old|test|legacy|deprecat|20\d{2}/i;

/** F004 — two different flag checks within this many characters of each other. */
export const NESTING_WINDOW_CHARS = 1500;

function sortDecls(decls: FlagDeclaration[]): FlagDeclaration[] {
  return [...decls].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

function sortUsages(usages: FlagUsage[]): FlagUsage[] {
  return [...usages].sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    return a.call < b.call ? -1 : a.call > b.call ? 1 : 0;
  });
}

/**
 * All finding rules — pure functions over (usages, declarations, occurrences).
 * Same input ⇒ same findings, same ids, same order (code → flag → file → line).
 */
export function applyRules(input: RulesInput): RulesOutput {
  const findings: Finding[] = [];
  const nestedFlags = new Map<string, string[]>();
  const { usages, declarations, occurrencesByFile } = input;

  const usedKeys = [...usages.keys()].sort();
  const declaredKeys = [...declarations.keys()].sort();

  // ── F001 — ghost flag: used in code, declared nowhere (high) ─────────────
  for (const flag of usedKeys) {
    if ((declarations.get(flag)?.length ?? 0) > 0) continue;
    const first = sortUsages(usages.get(flag) ?? [])[0];
    if (!first) continue;
    findings.push({
      id: `F001:${flag}:${first.file}:${first.line}`,
      code: "F001",
      severity: "high",
      title: `Ghost flag: ${flag}`,
      message: `${flag} is checked in code (${first.file}:${first.line}) but is declared in no flags.json, feature-flags.json, flags.config.json, flags/ directory or featureFlags literal — it boots on the client's silent default.`,
      fix: "Declare the flag (owner, expiry, default) before shipping the check.",
      flag,
      file: first.file,
      line: first.line,
    });
  }

  // ── F002 — stale flag: declared but never read anywhere (medium) ─────────
  for (const flag of declaredKeys) {
    if (usages.has(flag)) continue;
    const first = sortDecls(declarations.get(flag) ?? [])[0];
    if (!first) continue;
    findings.push({
      id: `F002:${flag}`,
      code: "F002",
      severity: "medium",
      title: `Stale flag: ${flag}`,
      message: `${flag} is declared in ${first.file}:${first.line} but is never checked anywhere in the code — the code moved on and the declaration is now debt.`,
      fix: "Delete it — stale flags drift from reality.",
      flag,
      file: first.file,
      line: first.line,
    });
  }

  // ── F003 — unowned flag: declaration missing owner AND expiry (low) ──────
  for (const flag of declaredKeys) {
    const bare = sortDecls(declarations.get(flag) ?? []).find(
      (d) => d.owner === undefined && d.expiresAt === undefined,
    );
    if (!bare) continue;
    findings.push({
      id: `F003:${flag}`,
      code: "F003",
      severity: "low",
      title: `Unowned flag: ${flag}`,
      message: `${flag}'s declaration at ${bare.file}:${bare.line} has no owner and no expiresAt/toggleAt — nobody is accountable for removing it.`,
      fix: "Set owner + removal date, or the flag lives forever.",
      flag,
      file: bare.file,
      line: bare.line,
    });
  }

  // ── F004 — nested flags: two different checks in one 1500-char window (medium)
  const files = [...occurrencesByFile.keys()].sort();
  for (const file of files) {
    const occs = [...(occurrencesByFile.get(file) ?? [])].sort(
      (a, b) => a.idx - b.idx || (a.flag < b.flag ? -1 : a.flag > b.flag ? 1 : 0),
    );
    let windowEnd = -1;
    for (let i = 0; i < occs.length; i += 1) {
      const a = occs[i];
      if (a.idx <= windowEnd) continue; // max one finding per window
      let partner: FileOcc | undefined;
      for (let j = i + 1; j < occs.length; j += 1) {
        const b = occs[j];
        if (b.idx - a.idx >= NESTING_WINDOW_CHARS) break;
        if (b.flag !== a.flag) {
          partner = b;
          break;
        }
      }
      if (!partner) continue;
      const id = `F004:${file}:${a.line}`;
      findings.push({
        id,
        code: "F004",
        severity: "medium",
        title: `Nested flags in ${file}`,
        message: `${a.flag} (line ${a.line}) and ${partner.flag} (line ${partner.line}) are checked within ${NESTING_WINDOW_CHARS} characters of each other — flag-in-flag logic multiplies into untestable permutations.`,
        fix: "Flatten — flag-in-flag logic explodes into untestable permutations.",
        file,
        line: a.line,
      });
      for (const flag of [a.flag, partner.flag]) {
        const arr = nestedFlags.get(flag) ?? [];
        arr.push(id);
        nestedFlags.set(flag, arr);
      }
      windowEnd = a.idx + NESTING_WINDOW_CHARS - 1;
    }
  }

  // ── F005 — zombie-named flag (info) ───────────────────────────────────────
  for (const flag of [...new Set([...usedKeys, ...declaredKeys])].sort()) {
    if (!ZOMBIE_NAME_RE.test(flag)) continue;
    findings.push({
      id: `F005:${flag}`,
      code: "F005",
      severity: "info",
      title: `Zombie-named flag: ${flag}`,
      message: `${flag} matches the zombie-name pattern (temp/tmp/old/test/legacy/deprecat/20xx) — names like this outlive their experiments and become permanent.`,
      fix: "Rename with intent or schedule removal — names like 'checkout_v2_test' become permanent.",
      flag,
    });
  }

  // ── F006 — default drift: code fallback ≠ declared default (medium) ──────
  for (const flag of declaredKeys) {
    const declaredDefault = sortDecls(declarations.get(flag) ?? [])
      .map((d) => d.default)
      .find((v) => v !== undefined);
    if (declaredDefault === undefined) continue;
    const drift = sortUsages(usages.get(flag) ?? []).filter(
      (u) => u.defaultArg !== undefined && u.defaultArg !== declaredDefault,
    )[0];
    if (!drift) continue;
    findings.push({
      id: `F006:${flag}`,
      code: "F006",
      severity: "medium",
      title: `Default drift: ${flag}`,
      message: `${flag} is declared with default ${String(declaredDefault)} but ${drift.file}:${drift.line} passes ${String(drift.defaultArg)} as the code-side fallback — two sources of truth for the same switch.`,
      fix: "One source of truth — read the default from the declaration.",
      flag,
      file: drift.file,
      line: drift.line,
    });
  }

  findings.sort((a, b) => {
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    const fa = a.flag ?? "";
    const fb = b.flag ?? "";
    if (fa !== fb) return fa < fb ? -1 : 1;
    const la = a.file ?? "";
    const lb = b.file ?? "";
    if (la !== lb) return la < lb ? -1 : 1;
    return (a.line ?? 0) - (b.line ?? 0);
  });

  return { findings, nestedFlags };
}
