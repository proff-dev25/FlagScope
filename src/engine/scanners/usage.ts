import { readFileSync } from "node:fs";
import type { FlagUsage, UsageCall } from "../types";
import type { WalkFile } from "../walk";
import { lineStartsOf, lineOf } from "./text";

const SCAN_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/**
 * Flag-check calls: isEnabled('x'), isFeatureEnabled('x'), flags.isEnabled("x"),
 * checkFlag('x'), featureEnabled('x'), featureFlag('x'), ldClient.variation('x', …),
 * unleash.isEnabled('x'), flags.getBoolean('x', { default: false }) …
 * Group 1 = call name, 2 = opening quote, 3 = flag name, 4 = raw 2nd-arg text.
 */
const RE_CALL =
  /\b(?:[A-Za-z_$][\w$]*\.)?(isEnabled|isFeatureEnabled|checkFlag|featureEnabled|featureFlag|getBoolean|variation)\s*\(\s*(["'])([^"']+)\2\s*([^)]*)\)/g;

/** Env-style boolean flags: process.env.FEATURE_X / FLAG_X / ENABLE_X */
const RE_ENV_DOT = /\bprocess\.env\.((?:FEATURE|FLAG|ENABLE)_[A-Za-z0-9_]+)/g;
const RE_ENV_BRACKET = /\bprocess\.env\[(['"])((?:FEATURE|FLAG|ENABLE)_[A-Za-z0-9_]+)\1\]/g;
/** Vite-fronted env flags: import.meta.env.VITE_FEATURE_X */
const RE_ENV_IMPORT_META = /\bimport\.meta\.env\.((?:VITE_)?(?:FEATURE|FLAG|ENABLE)_[A-Za-z0-9_]+)/g;

export interface FileOcc {
  flag: string;
  /** character index of the check inside the file (for 1500-char nesting windows) */
  idx: number;
  line: number;
}

export interface UsageScanResult {
  usages: Map<string, FlagUsage[]>;
  occurrencesByFile: Map<string, FileOcc[]>;
  filesRead: string[];
}

export function isUsageFile(rel: string): boolean {
  const dot = rel.lastIndexOf(".");
  if (dot <= rel.lastIndexOf("/")) return false; // no extension
  return SCAN_EXTS.has(rel.slice(dot).toLowerCase());
}

/** Parse the raw 2nd-argument text of a flag call into an explicit boolean default. */
export function parseSecondArg(raw: string): boolean | undefined {
  const t = raw.trim();
  if (t === "") return undefined;
  const first = t.replace(/^,/, "").split(",")[0].trim();
  if (first === "true") return true;
  if (first === "false") return false;
  const obj = /^\{\s*["']?default["']?\s*:\s*(true|false)\s*,?\s*\}$/.exec(first);
  if (obj) return obj[1] === "true";
  return undefined;
}

/**
 * Env-flag normalization: strip the VITE_ frontend prefix, strip the
 * FEATURE_/FLAG_/ENABLE_ marker, lowercase and convert underscores to dashes
 * so ENABLE_NEW_QUEUE becomes the flag key `new-queue`.
 */
export function normalizeEnvFlag(raw: string): string {
  let n = raw.replace(/^VITE_/i, "");
  n = n.replace(/^(?:FEATURE|FLAG|ENABLE)_/i, "");
  return n.toLowerCase().replace(/_/g, "-");
}

/**
 * Extract flag USAGE from code files.
 * Regex-based (not AST): fast, dependency-free, deterministic. See docs/DOCS.md
 * §14 for the known limitations (template-literal keys, dynamic access, …).
 */
export function scanUsage(files: WalkFile[]): UsageScanResult {
  const usages = new Map<string, FlagUsage[]>();
  const occurrencesByFile = new Map<string, FileOcc[]>();
  const seen = new Set<string>();
  const filesRead: string[] = [];

  for (const f of files) {
    if (!isUsageFile(f.rel)) continue;
    let text: string;
    try {
      text = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    filesRead.push(f.rel);

    const starts = lineStartsOf(text);
    const occs: FileOcc[] = [];

    const add = (flag: string, call: UsageCall, defaultArg: boolean | undefined, idx: number): void => {
      const line = lineOf(starts, idx);
      const dedupe = `${call}|${flag}|${f.rel}|${line}|${defaultArg === undefined ? "?" : String(defaultArg)}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);
      const arr = usages.get(flag) ?? [];
      arr.push({ flag, file: f.rel, line, call, ...(defaultArg !== undefined ? { defaultArg } : {}) });
      usages.set(flag, arr);
      occs.push({ flag, idx, line });
    };

    for (const m of text.matchAll(RE_CALL)) {
      add(m[3], m[1] as UsageCall, parseSecondArg(m[4] ?? ""), m.index ?? 0);
    }
    for (const m of text.matchAll(RE_ENV_DOT)) {
      add(normalizeEnvFlag(m[1]), "env", undefined, m.index ?? 0);
    }
    for (const m of text.matchAll(RE_ENV_BRACKET)) {
      add(normalizeEnvFlag(m[2]), "env", undefined, m.index ?? 0);
    }
    for (const m of text.matchAll(RE_ENV_IMPORT_META)) {
      add(normalizeEnvFlag(m[1]), "env", undefined, m.index ?? 0);
    }

    occs.sort((a, b) => a.idx - b.idx || (a.flag < b.flag ? -1 : a.flag > b.flag ? 1 : 0));
    occurrencesByFile.set(f.rel, occs);
  }

  // Deterministic ordering: file → line → call → default.
  for (const [flag, list] of usages) {
    list.sort((a, b) => {
      if (a.file !== b.file) return a.file < b.file ? -1 : 1;
      if (a.line !== b.line) return a.line - b.line;
      if (a.call !== b.call) return a.call < b.call ? -1 : 1;
      const da = a.defaultArg === undefined ? "" : String(a.defaultArg);
      const db = b.defaultArg === undefined ? "" : String(b.defaultArg);
      return da < db ? -1 : da > db ? 1 : 0;
    });
    usages.set(flag, list);
  }

  return { usages, occurrencesByFile, filesRead };
}
