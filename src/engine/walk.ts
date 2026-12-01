import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Dirent } from "node:fs";

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage", ".flagscope"]);
const MAX_FILE_BYTES = 1_000_000; // 1MB — skip anything bigger for usage scanning

export interface WalkFile {
  abs: string;
  /** posix-style path relative to the scan root */
  rel: string;
  size: number;
}

/**
 * Deterministic recursive directory walker.
 * - skips node_modules, .git, dist, build, .next, coverage (exact dir names)
 * - skips files > 1MB
 * - output sorted by relative path so scan results are stable
 */
export function walk(rootAbs: string): WalkFile[] {
  const out: WalkFile[] = [];
  const visit = (abs: string, rel: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return; // unreadable dir — skip silently
    }
    for (const entry of entries) {
      const childAbs = join(abs, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        visit(childAbs, childRel);
      } else if (entry.isFile()) {
        let size = 0;
        try {
          size = statSync(childAbs).size;
        } catch {
          continue;
        }
        if (size > MAX_FILE_BYTES) continue;
        out.push({ abs: childAbs, rel: childRel, size });
      }
    }
  };
  visit(rootAbs, "");
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}
