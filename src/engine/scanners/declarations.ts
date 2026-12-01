import { readFileSync } from "node:fs";
import type { DeclSource, FlagDeclaration } from "../types";
import type { WalkFile } from "../walk";
import {
  escapeRegExp,
  lineOf,
  lineStartsOf,
  matchBrace,
  skipString,
  skipValue,
  skipWsAndComments,
  stripTrailingCommas,
  stripTsComments,
  unescapeTsLiteral,
} from "./text";

const DECL_JSON_NAMES = new Set(["flags.json", "feature-flags.json", "flags.config.json"]);

const RE_FEATURE_FLAGS_LITERAL = /\bfeatureFlags\b\s*[:=]\s*\{/g;

// Field regexes for the TS-literal regex fallback (unquoted keys, comments,
// trailing commas — anything that keeps the sanitized literal from JSON.parse).
const RE_TS_DESCRIPTION = /(?:^|[,{])\s*description\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/;
const RE_TS_OWNER = /(?:^|[,{])\s*owner\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/;
const RE_TS_CREATED = /(?:^|[,{])\s*createdAt\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/;
const RE_TS_EXPIRY = /(?:^|[,{])\s*(?:expiresAt|toggleAt)\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/;
const RE_TS_DEFAULT_BOOL = /(?:^|[,{])\s*(?:default|initial|enabled)\s*:\s*(true|false)\b/;
const RE_TS_DEFAULT_OBJ =
  /(?:^|[,{])\s*(?:default|initial|enabled)\s*:\s*\{\s*(?:["']?(?:enabled|initial|default)["']?\s*:\s*)?(true|false)/;

/** Normalized metadata for one flag entry, however it was written. */
export interface NormalizedEntry {
  description?: string;
  owner?: string;
  createdAt?: string;
  expiresAt?: string;
  default?: boolean;
}

export interface DeclScanResult {
  declarations: FlagDeclaration[];
  filesRead: string[];
}

/** flags.json / feature-flags.json / flags.config.json at any depth, or any *.json inside a `flags/` directory. */
export function isDeclarationFile(rel: string): boolean {
  const slash = rel.lastIndexOf("/");
  const base = slash === -1 ? rel : rel.slice(slash + 1);
  if (DECL_JSON_NAMES.has(base)) return true;
  const dir = slash === -1 ? "" : rel.slice(0, slash);
  const dirLeaf = dir.split("/").pop() ?? "";
  return dirLeaf === "flags" && base.toLowerCase().endsWith(".json");
}

function isTsFile(rel: string): boolean {
  const dot = rel.lastIndexOf(".");
  if (dot <= rel.lastIndexOf("/")) return false;
  return rel.slice(dot).toLowerCase() === ".ts";
}

function normalizeDefault(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.enabled === "boolean") return o.enabled;
    if (typeof o.initial === "boolean") return o.initial;
    if (typeof o.default === "boolean") return o.default;
  }
  return undefined;
}

/** Normalize a raw declaration object (JSON or parsed TS literal) into known metadata. */
export function normalizeEntry(raw: Record<string, unknown>): NormalizedEntry {
  const out: NormalizedEntry = {};
  if (typeof raw.description === "string") out.description = raw.description;
  if (typeof raw.owner === "string") out.owner = raw.owner;
  if (typeof raw.createdAt === "string") out.createdAt = raw.createdAt;
  const exp = raw.expiresAt ?? raw.toggleAt;
  if (typeof exp === "string") out.expiresAt = exp;
  out.default = normalizeDefault(raw.default ?? raw.initial ?? raw.enabled);
  return out;
}

// ── JSON declaration files ──────────────────────────────────────────────────

/** Accept map form { flag: meta }, { flags: … } wrapper and [ { name|key|flag, … } ] arrays. */
function jsonFlagEntries(parsed: unknown): Array<[string, unknown]> {
  if (Array.isArray(parsed)) {
    const out: Array<[string, unknown]> = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const o = item as Record<string, unknown>;
      const name =
        typeof o.name === "string" ? o.name : typeof o.key === "string" ? o.key : typeof o.flag === "string" ? o.flag : "";
      if (name) out.push([name, o]);
    }
    return out;
  }
  if (parsed && typeof parsed === "object") {
    const o = parsed as Record<string, unknown>;
    if (o.flags !== undefined) return jsonFlagEntries(o.flags);
    return Object.entries(o);
  }
  return [];
}

function jsonSourceFor(rel: string): DeclSource {
  const slash = rel.lastIndexOf("/");
  const base = slash === -1 ? rel : rel.slice(slash + 1);
  if (base === "flags.json") return "flags.json";
  if (base === "feature-flags.json") return "feature-flags.json";
  if (base === "flags.config.json") return "flags.config.json";
  return "flags-dir";
}

/** Best-effort line number: the first `"flag":` (or `'flag':`) key position, else first mention. */
function jsonLineOf(text: string, starts: number[], flag: string): number {
  const keyRe = new RegExp(`["']${escapeRegExp(flag)}["']\\s*:`);
  const m = keyRe.exec(text);
  const idx = m ? m.index : text.indexOf(flag);
  return lineOf(starts, idx === -1 ? 0 : idx);
}

function parseFlagJsonFile(f: WalkFile): FlagDeclaration[] {
  const text = readFileSync(f.abs, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const starts = lineStartsOf(text);
  const source = jsonSourceFor(f.rel);
  const decls: FlagDeclaration[] = [];
  for (const [flag, raw] of jsonFlagEntries(parsed)) {
    let meta: NormalizedEntry | undefined;
    if (typeof raw === "boolean") {
      meta = { default: raw };
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      meta = normalizeEntry(raw as Record<string, unknown>);
    }
    if (!meta) continue;
    decls.push({ flag, source, file: f.rel, line: jsonLineOf(text, starts, flag), ...meta });
  }
  return decls;
}

// ── featureFlags object literals in .ts config files ───────────────────────

interface TopEntry {
  key: string;
  keyStart: number;
  isObject: boolean;
  valueStart: number;
  valueEnd: number;
}

/** Iterate the top-level `key: value` entries of an object-literal body (string/comment aware). */
function iterateTopLevelEntries(body: string): TopEntry[] {
  const entries: TopEntry[] = [];
  let i = 0;
  while (i < body.length) {
    i = skipWsAndComments(body, i);
    if (i >= body.length) break;
    if (body[i] === ",") {
      i += 1;
      continue;
    }
    const keyStart = i;
    let key = "";
    const c = body[i];
    if (c === '"' || c === "'") {
      const end = skipString(body, i);
      if (end <= i + 1) break;
      key = unescapeTsLiteral(body.slice(i + 1, end - 1));
      i = end;
    } else {
      let j = i;
      while (j < body.length && /[A-Za-z0-9_$-]/.test(body[j])) j += 1;
      if (j === i) {
        i = j + 1;
        continue;
      }
      key = body.slice(i, j);
      i = j;
    }
    i = skipWsAndComments(body, i);
    if (body[i] !== ":") continue;
    i += 1;
    i = skipWsAndComments(body, i);
    const valueStart = i;
    let isObject = false;
    let valueEnd = i;
    if (body[i] === "{") {
      const close = matchBrace(body, i);
      if (close === -1) break;
      isObject = true;
      valueEnd = close + 1;
    } else {
      valueEnd = skipValue(body, i);
      if (valueEnd <= i) valueEnd = i + 1;
    }
    entries.push({ key, keyStart, isObject, valueStart, valueEnd });
    i = valueEnd;
  }
  return entries;
}

function tsDefaultField(src: string): boolean | undefined {
  const m = RE_TS_DEFAULT_BOOL.exec(src);
  if (m) return m[1] === "true";
  const m2 = RE_TS_DEFAULT_OBJ.exec(src);
  if (m2) return m2[1] === "true";
  return undefined;
}

function tsStringField(src: string, re: RegExp): string | undefined {
  const m = re.exec(src);
  if (!m) return undefined;
  const raw = m[1] ?? m[2];
  return raw === undefined ? undefined : unescapeTsLiteral(raw);
}

/** Parse one TS-literal entry object: sanitized JSON.parse first, regex fallback second. */
function parseTsEntry(inner: string): NormalizedEntry | undefined {
  const sanitized = stripTrailingCommas(stripTsComments(inner)).trim();
  if (sanitized.length > 0) {
    try {
      const parsed: unknown = JSON.parse(`{${sanitized}}`);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return normalizeEntry(parsed as Record<string, unknown>);
      }
    } catch {
      // fall through to the regex fallback
    }
  }
  const entry: NormalizedEntry = {
    description: tsStringField(inner, RE_TS_DESCRIPTION),
    owner: tsStringField(inner, RE_TS_OWNER),
    createdAt: tsStringField(inner, RE_TS_CREATED),
    expiresAt: tsStringField(inner, RE_TS_EXPIRY),
    default: tsDefaultField(inner),
  };
  if (
    entry.description === undefined &&
    entry.owner === undefined &&
    entry.createdAt === undefined &&
    entry.expiresAt === undefined &&
    entry.default === undefined
  ) {
    return undefined;
  }
  return entry;
}

function scanTsLiterals(f: WalkFile): FlagDeclaration[] {
  const text = readFileSync(f.abs, "utf8");
  const decls: FlagDeclaration[] = [];
  const starts = lineStartsOf(text);
  for (const m of text.matchAll(RE_FEATURE_FLAGS_LITERAL)) {
    const objOpen = (m.index ?? 0) + m[0].length - 1;
    const objClose = matchBrace(text, objOpen);
    if (objClose === -1) continue;
    const body = text.slice(objOpen + 1, objClose);
    const baseOffset = objOpen + 1;
    for (const entry of iterateTopLevelEntries(body)) {
      if (!entry.isObject) continue; // shorthand boolean/string values are not metadata entries
      const inner = body.slice(entry.valueStart + 1, entry.valueEnd - 1);
      const meta = parseTsEntry(inner);
      if (!meta) continue;
      decls.push({
        flag: entry.key,
        source: "ts-literal",
        file: f.rel,
        line: lineOf(starts, baseOffset + entry.keyStart),
        ...meta,
      });
    }
  }
  return decls;
}

/**
 * Extract flag DECLARATIONS from flags.json / feature-flags.json /
 * flags.config.json / flags/*.json and `featureFlags` object literals in .ts
 * config files. JSON is parsed with JSON.parse; TS literals go through a
 * string-aware brace matcher with a regex fallback for unquoted keys.
 */
export function scanDeclarations(files: WalkFile[]): DeclScanResult {
  const declarations: FlagDeclaration[] = [];
  const filesRead: string[] = [];
  for (const f of files) {
    if (isDeclarationFile(f.rel)) {
      let decls: FlagDeclaration[] = [];
      try {
        decls = parseFlagJsonFile(f);
      } catch {
        decls = [];
      }
      filesRead.push(f.rel);
      declarations.push(...decls);
      continue;
    }
    if (!isTsFile(f.rel)) continue;
    let text: string;
    try {
      text = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    if (!RE_FEATURE_FLAGS_LITERAL.test(text)) continue;
    RE_FEATURE_FLAGS_LITERAL.lastIndex = 0;
    filesRead.push(f.rel);
    try {
      declarations.push(...scanTsLiterals(f));
    } catch {
      // unreadable/malformed literal — skip silently
    }
  }
  declarations.sort((a, b) =>
    a.flag === b.flag ? (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1) : a.flag < b.flag ? -1 : 1,
  );
  return { declarations, filesRead };
}
