/**
 * Small text helpers shared by the scanners: line computation, string-aware
 * JS-literal navigation (brace matching, comment stripping). All best-effort
 * and deterministic — same input ⇒ same output.
 */

/** Index of every line start (text[0] is line 1). */
export function lineStartsOf(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

/** 1-based line number for a character index (binary search over line starts). */
export function lineOf(starts: number[], idx: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= idx) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Skip a string literal whose opening quote is at i; returns the index after the closing quote. */
export function skipString(text: string, i: number): number {
  const quote = text[i];
  let j = i + 1;
  while (j < text.length) {
    if (text[j] === "\\") {
      j += 2;
      continue;
    }
    if (text[j] === quote) return j + 1;
    j += 1;
  }
  return j;
}

/** Index of the `}` matching the `{` at openIdx (string-aware), or -1. */
export function matchBrace(text: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(text, i);
      continue;
    }
    if (c === "{") {
      depth += 1;
      i += 1;
      continue;
    }
    if (c === "}") {
      depth -= 1;
      if (depth === 0) return i;
      i += 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

/** Advance past whitespace and // / *…* comments starting at i. */
export function skipWsAndComments(text: string, i: number): number {
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1] ?? "";
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      i += 1;
      continue;
    }
    if (c === "/" && n === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    break;
  }
  return i;
}

/** Advance past one JS-ish value starting at i; returns the index after it. */
export function skipValue(text: string, i: number): number {
  const c = text[i];
  if (c === '"' || c === "'" || c === "`") return skipString(text, i);
  if (c === "{") {
    const close = matchBrace(text, i);
    return close === -1 ? text.length : close + 1;
  }
  if (c === "[") {
    let depth = 0;
    let j = i;
    while (j < text.length) {
      const ch = text[j];
      if (ch === '"' || ch === "'" || ch === "`") {
        j = skipString(text, j);
        continue;
      }
      if (ch === "[") depth += 1;
      else if (ch === "]") {
        depth -= 1;
        if (depth === 0) return j + 1;
      }
      j += 1;
    }
    return j;
  }
  while (i < text.length && !",}\n".includes(text[i])) i += 1;
  return i;
}

/** Strip // and block comments without touching string literal contents. */
export function stripTsComments(text: string): string {
  const out: string[] = [];
  let i = 0;
  let state: "code" | "line" | "block" | "quote" = "code";
  let quote = "";
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1] ?? "";
    if (state === "code") {
      if (c === "/" && n === "/") {
        state = "line";
        i += 2;
        continue;
      }
      if (c === "/" && n === "*") {
        state = "block";
        i += 2;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        state = "quote";
        quote = c;
        out.push(c);
        i += 1;
        continue;
      }
      out.push(c);
      i += 1;
      continue;
    }
    if (state === "line") {
      if (c === "\n") {
        state = "code";
        out.push(c);
      }
      i += 1;
      continue;
    }
    if (state === "block") {
      if (c === "*" && n === "/") {
        state = "code";
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    // quote
    if (c === "\\") {
      out.push(c, n);
      i += 2;
      continue;
    }
    if (c === quote) state = "code";
    out.push(c);
    i += 1;
  }
  return out.join("");
}

/** Remove trailing commas before } or ] so a sanitized TS literal can hit JSON.parse. */
export function stripTrailingCommas(text: string): string {
  return text.replace(/,(\s*[}\]])/g, "$1");
}

/** Best-effort unescape of a single-quoted TS string literal body. */
export function unescapeTsLiteral(s: string): string {
  return s.replace(/\\(.)/g, (_m, ch: string) => {
    if (ch === "n") return "\n";
    if (ch === "t") return "\t";
    if (ch === "r") return "\r";
    return ch;
  });
}
