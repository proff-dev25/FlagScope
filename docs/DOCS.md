# FlagScope — documentation

> Every feature flag you *check*, where it is *declared*, and the lifecycle debt between them — in one matrix, one severity-scored report, one CI gate, one web UI.

## 1. What is FlagScope?

FlagScope is a standalone, open-source **feature-flag debt auditor**. It scans a project for flag **usage** in code (`isEnabled('x')`, `isFeatureEnabled`, `ldClient.variation`, `unleash.isEnabled`, env-style `FEATURE_X` reads), parses every **declaration** source (`flags.json`, `feature-flags.json`, `flags.config.json`, `flags/*.json`, `featureFlags` TS literals), and reconciles the two sides into:

- a **lifecycle matrix** — one row per flag: is it used? declared? owned? described? expiring? default known? pass/fail,
- **severity-scored findings** (F001–F006) with stable, diff-friendly ids,
- a **CI audit gate** with baseline files for incremental adoption,
- **typed `flags.ts` codegen** — a const registry + exhaustive `isFlagEnabled()` helper.

It ships as a CLI (`flagscope scan | matrix | audit | baseline | codegen`) and a small Express web UI with full CLI ⇄ UI parity. No test framework, no build step, regex-based and deterministic.

## 2. The problem

Feature flags are deferred decisions living in code and config at the same time — and nothing connects them:

| Failure mode | Typical symptom |
| --- | --- |
| Code checks a flag nobody declared | Boots on a silent default; nobody knows the flag exists |
| Flag declared but never read | Dead weight drifts in every provider dashboard |
| No owner, no expiry | "Temporary" flag becomes permanent infrastructure |
| Flag inside flag | Test permutations explode: 4 flags = 16 code paths |
| Code default ≠ declared default | The one place the default changes, nothing fails |

Code review catches none of this reliably. FlagScope makes the whole flag lifecycle visible in one matrix and testable in one gate.

## 3. Features — CLI ⇄ UI

| Feature | CLI | Web UI |
| --- | --- | --- |
| Lifecycle matrix (flags × lifecycle fields) | `matrix` | Matrix tab |
| Severity-scored findings | `scan` | Findings tab (+ severity filters) |
| JSON report | `scan --json` / `--out` | `GET /api/report` |
| CI audit gate + baselines | `audit` / `baseline` | — (the gate belongs in CI) |
| Typed `flags.ts` codegen | `codegen` | Codegen tab + copy button |
| Full documentation | — | Docs tab (`GET /api/docs`) |
| Re-scan on demand | re-run the command | Re-scan button (`POST /api/scan`) |
| **Analyze any project (input)** | `scan /path/to/project` | **Analyze any project** card + `POST /api/scan {"path": …}` |
| Scan history | re-run per target | Recent scans card (`GET /api/history`) |
| Report export | `scan --json --out <file>` | `⬇ JSON` / `⬇ MD` buttons (`GET /api/export`) |

## 4. Architecture

```
flagscope/
├── bin/flagscope.mjs          # node launcher (tsx register → CLI)
├── src/
│   ├── cli/index.ts           # Commander CLI: scan / audit / baseline / matrix / codegen
│   ├── server/index.ts        # Express: /api/* + static UI (default port 3106)
│   ├── ui/                    # vanilla SPA: index.html, styles.css, app.js
│   ├── md.ts                  # dependency-free Markdown → HTML (Docs tab)
│   └── engine/
│       ├── walk.ts            # deterministic walker (skips junk dirs, >1MB files)
│       ├── scanners/
│       │   ├── usage.ts       # flag checks in code + env-style FEATURE_* reads
│       │   └── declarations.ts# flags.json / feature-flags.json / TS literals
│       ├── rules.ts           # F001–F006
│       ├── codegen.ts         # typed flags.ts generator
│       ├── reporter.ts        # version, JSON, ANSI tables
│       └── types.ts           # shared contracts
├── fixtures/demo-app/         # deliberately indebted demo repo (6 findings)
└── docs/DOCS.md               # this file
```

Data flow:

```
 ┌──────────────────── sources ────────────────────┐
 │ code (.ts/.tsx/.js/…)      flags.json /         │
 │                            feature-flags.json / │
 │                            featureFlags literals│
 └──────────┬──────────────────────────┬──────────┘
            ▼                          ▼
    scanners/usage             scanners/declarations
    (FlagUsage)                (FlagDeclaration)
            │                          │
            └──────────┬───────────────┘
                       ▼
              rules.ts — F001–F006,
              severity, matrix status
                       ▼
        FlagScopeReport { meta, flags[], findings[], stats }
                       ▼
        ┌──────────────┴──────────────┐
        ▼                             ▼
  CLI (tables / JSON / gate)    Express server → web UI
```

## 5. Quickstart (30 seconds)

```bash
bun install                                      # or npm install
bun run cli -- scan fixtures/demo-app            # human-readable report
bun run cli -- scan fixtures/demo-app --json     # machine-readable report
bun run demo                                     # golden gate — exit 1 on mismatch
PORT=3106 bun src/server/index.ts                # web UI on http://localhost:3106
```

The bundled fixture is deliberately indebted: **6 findings — 0 critical, 1 high, 3 medium, 1 low, 1 info** across **8 tracked flags** in 9 files.

## 6. CLI reference

| Command | Flags | What it does | Exit codes |
| --- | --- | --- | --- |
| `flagscope scan [dir]` | `--json`, `--out <file>` | Print summary + findings + lifecycle matrix (optionally JSON / write JSON) | 0, 2 |
| `flagscope audit [dir]` | `--max-severity <level>` (default `high`), `--baseline <file>` | Exit 1 if any finding at severity ≥ max survives the baseline | 0, 1, 2 |
| `flagscope baseline [dir]` | `--out <file>` (default `.flagscope-baseline.json`) | Write current finding ids as `{"ids":[…]}` | 0, 2 |
| `flagscope matrix [dir]` | — | ASCII `✓`/`·` lifecycle matrix | 0, 2 |
| `flagscope codegen [dir]` | `--out <file>` | Generate typed `flags.ts` (stdout or file) | 0, 2 |
| `flagscope score [dir]` | `--json` | The 0–100 hygiene score + grade (A–F) + per-finding deduction breakdown | 0, 2 |
| `flagscope cleanup [dir]` | `--out <file>` | The ordered flag-cleanup plan as checklist markdown (stdout or file) | 0, 2 |
| `flagscope demo` | — | Scan the bundled fixture and verify the golden counts | 0, 1 |

Exit codes: **0** clean / within gate / demo golden matched · **1** audit gate failed / demo golden mismatch · **2** usage error (bad dir, bad baseline, unknown flag).

A baseline is plain JSON — `{"ids": ["F001:new-checkout-flow:src/checkout.ts:16", …]}`. Commit one and the gate only fails on *new* debt. Ids are `CODE:FLAG[:file:line]`, stable for a given flag at a given location.

Paths: all tool-owned paths resolve via `import.meta.url` (never `process.cwd()`); relative arguments resolve against the FlagScope package directory, absolute paths audit external repositories.

## 7. HTTP API (default port 3106)

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/health` | `{ok: true, name: "flagscope", version, uptimeSec, flagCount, scannedAt}` |
| GET | `/api/report` | Full `FlagScopeReport` JSON (boot scan of `fixtures/demo-app`) |
| POST | `/api/scan` | Scan — `{"path": "/any/project"}` audits any folder (omitting `path` rescans the demo fixture); returns the fresh report |
| POST | `/api/scan/reset` | Restore the bundled demo fixture as the scan target |
| GET | `/api/codegen` | `{file: "flags.ts", content}` |
| GET | `/api/history` | Last 8 scans, newest first (`{entries: [{id, at, target, summary, report}]}`) |
| GET | `/api/score` | The hygiene score: `{score (0–100), grade, deductions: [{code, reason, count, weight, total}], breakdown}` |
| GET | `/api/cleanup` | `{file: "flag-cleanup-plan.md", groups, markdown}` — the ordered cleanup checklist |
| GET | `/api/export?format=json\|md\|csv` | Download the current report as an attachment (`flagscope-report.json` / `flagscope-report.md` / `flagscope-lifecycle.csv`) |
| GET | `/api/docs` | `{markdown, html}` — this document rendered |
| GET | `/` | The web UI (`__XT_PORT__` template placeholders replaced with the real port) |
| * | unknown `/api/*` | JSON 404 |

HTML and API responses carry `Cache-Control: no-store`. The port comes from `process.env.PORT` and defaults to 3106.

## 8. Web UI guide

Five tabs, vanilla JS, no build step, no CDN:

- **Matrix** — four stat cards (Total flags / Ghost / Stale / Unowned), export buttons (`⬇ JSON`, `⬇ MD`, `⬇ CSV`), the **Analyze any project** card (type any folder path → **Analyze**; **Demo fixture** restores the bundle), the **Recent scans** card (last 8 scans, click to reopen), and the full lifecycle matrix: `✓` present / `·` absent per field, status chip = worst finding severity, clean rows show `✓ pass`.
- **Findings** — severity filter chips (All / Critical / High / Medium / Low / Info) and one card per finding: severity-colored code chip, title, message, mono `file:line`, and a `→ Fix:` action line. Empty state when a filter matches nothing.
- **Cleanup** — the hygiene score card (0–100 + grade + per-finding deduction breakdown), lifecycle breakdown stats (flags / findings / owned / with expiry), and the copyable cleanup-plan markdown.
- **Codegen** — the generated typed `flags.ts` in a scrollable `<pre>` with a copy button (Clipboard API with a `textarea` fallback).
- **Docs** — `docs/DOCS.md`, rendered server-side by the dependency-free Markdown renderer.

Tab data is lazy-loaded on first open and cached in memory; skeletons show while loading; if the API is unreachable you get `⚠ API unreachable — is the FlagScope server running?`. The layout is responsive: stat cards go 4 → 2 columns under 900px and 1 column under 560px.

## 9. CLI ⇄ UI parity

| Data | CLI surface | UI surface | Same source |
| --- | --- | --- | --- |
| Full report | `scan` output | Matrix + Findings | `scan()` |
| Lifecycle matrix | `matrix` | Matrix table | `flags[]` |
| Findings | findings table | Finding cards | `findings[]` |
| Codegen | `codegen` | Codegen tab | `generateFlagsModule()` |
| Hygiene score | `score` | Cleanup tab score card | `computeScore()` |
| Cleanup plan | `cleanup` | Cleanup tab plan viewer | `buildCleanupPlan()` |
| Docs | `docs/DOCS.md` | Docs tab | same file via `/api/docs` |

## 10. How it helps engineers — three concrete scenarios

### Scenario A — the ghost flag

A teammate ships `if (isEnabled('new-checkout-flow'))` with a typo'd key and moves on. The flag exists in nobody's dashboard, the code path is controlled by a silent `false`, and QA tests the old flow wondering why the new one never appears. `flagscope scan` surfaces **F001 (high): used in code but declared nowhere** — with the exact check site. Ten seconds to fix, one fewer "why is my feature off" thread.

### Scenario B — the flag cleanup sprint

Every quarter the team budgets a day for flag removal — then spends it guessing which flags are safe to delete. `flagscope matrix` answers mechanically: every flag with `USED ·` is dead code, every flag with `EXPIRY ·` has no removal date, **F002 (medium)** lists each stale flag. The sprint becomes a checklist instead of archaeology.

### Scenario C — pre-merge gate for flag work

Add one step to CI:

```yaml
- run: bun run cli -- audit . --max-severity high
```

The first run fails with the existing debt, so you generate a baseline once and commit it. From then on the gate is silent about known flags and turns red **only for new debt** — a ghost flag, a fresh zombie name (`F005`), or a default that drifted between code and declaration (`F006`). That is exactly the diff a reviewer should look at.

## 11. What it scans

| Source | Files | Extracts |
| --- | --- | --- |
| Code usage | `.ts` `.tsx` `.js` `.jsx` `.mjs` `.cjs` (≤1MB) | `isEnabled('x')`, `isFeatureEnabled`, `checkFlag`, `featureEnabled`, `featureFlag`, `ldClient.variation('x'`, `unleash.isEnabled('x')`, `flags.getBoolean('x')` — with optional 2nd-arg defaults; env-style `FEATURE_*` / `FLAG_*` / `ENABLE_*` reads |
| Declarations | `flags.json`, `feature-flags.json`, `flags.config.json`, `flags/*.json` | JSON entries with `description?`, `owner?`, `createdAt?`, `expiresAt?`/`toggleAt?`, `default?`/`initial?`/`enabled?` |
| Declarations | `featureFlags` object literals in `.ts` config files | same fields, regex-parsed |

The walker skips `node_modules/`, `.git/`, `dist/`, `build/`, `.next/`, `coverage/` and any file larger than 1MB, and sorts deterministically so repeated scans produce identical output.

## 12. Findings reference

| Code | Severity | Meaning |
| --- | --- | --- |
| F001 | high | Used in code but declared nowhere — boots on a silent default |
| F002 | medium | Declared but never read — stale flag, dead weight |
| F003 | low | Declaration has no owner and no expiry — debt nobody owns |
| F004 | medium | Two different flags checked within the same window — nested-flag logic explosion |
| F005 | info | Zombie-named flag (`temp`, `tmp`, `old`, `test`, `legacy`, a year) — permanent-looking debt |
| F006 | medium | Code-side default differs from the declared default — two sources of truth |

## 13. Limitations & roadmap

**Known limitations**

- The usage scan is **regex-based**, not AST: computed flag names (`isEnabled(prefix + name)`), aliased helper functions (`const gate = isEnabled`) and provider SDK calls not in the pattern list are not tracked.
- **F005** (zombie name) is a **name-pattern heuristic** — flags containing `temp`, `old`, `test`, `legacy`, or a year substring can false-positive on legitimate names.
- TS-literal declaration parsing is best-effort; exotic shapes (spread entries, generated flags) may be missed.
- Flags are tracked globally; per-tenant / per-context flag state is out of scope.
- No provider APIs yet — LaunchDarkly / Unleash / Statsig adapters are on the roadmap.

**Roadmap**

- Provider adapters: import flags from LaunchDarkly / Unleash / Statsig.
- AST pass for computed flag names.
- Flag-age reporting via git blame (`oldest live flag: 643 days`).
- Per-service matrices for monorepos.

## 14. FAQ

**Why regex instead of an AST?** Zero dependencies, millisecond scans, deterministic ids. The documented dynamic-name misses are the trade-off; an AST pass is on the roadmap.

**Why is F004 a finding at all?** Nested flags are the top cause of untestable combinatorial explosion: each added flag inside a flag doubles the states QA must cover. FlagScope points at the window so you can flatten it.

**Does the web server only audit the fixture?** No. It boots on the bundled `fixtures/demo-app` so the demo is self-contained, but the Matrix tab's **Analyze any project** card (or `POST /api/scan {"path": …}`) points it at any folder on this machine — the same deterministic engine the CLI runs. `POST /api/scan/reset` returns to the demo fixture at any time.

**Does it talk to my flag provider?** Not yet — v0.1 audits what is in the repo (code + declaration files). Provider adapters are on the roadmap.

**Windows?** Yes. All report paths are posix-normalized for stability across platforms.

## 15. Contributing

```bash
bun install
bunx tsc --noEmit                              # typecheck must stay clean
bun run cli -- scan fixtures/demo-app --json   # golden: 6 findings · 8 flags
bun run demo                                   # golden gate — exit 1 on mismatch
```

`fixtures/demo-app` is the golden test: it must always produce exactly 0 critical / 1 high / 3 medium / 1 low / 1 info findings across 8 tracked flags. If you change the engine, make the fixture agree — and keep the no-build-step, no-test-framework, no-CDN philosophy intact. PRs welcome.

## 16. License

MIT © Anik Paul — see `LICENSE`.

## Analyze any project from the UI

The Matrix tab has an **Analyze any project** card. Type any project folder path on this machine
(absolute, or relative to the FlagScope root) and press **Analyze** — the same deterministic engine
the CLI runs will audit that project's feature flags and render its lifecycle matrix, findings and
codegen. **Demo fixture** restores the bundled example at any time.

- API: `POST /api/scan` with `{"path": "/path/to/project"}` (400 with an actionable message when the path is missing/not a directory); `POST /api/scan/reset` returns to the demo fixture.
- CLI parity: `flagscope scan /path/to/project` does exactly the same scan.

## Pro features

### Scan history

Every scan — boot, demo restore or "analyze any project" — is recorded in an in-memory
ring buffer (last 8). The Matrix tab's **Recent scans** card lists them (target, time,
finding summary); clicking an entry reopens that full report instantly.

- API: `GET /api/history` → `{ entries: [{ id, at, target, summary, report }] }` (newest first).

### Report export

Download the current report as a standalone file from the Matrix toolbar.

- `⬇ JSON` → `flagscope-report.json` — the full machine-readable report.
- `⬇ MD` → `flagscope-report.md` — a GitHub-ready Markdown document (summary table,
  findings table, lifecycle matrix).
- `⬇ CSV` → `flagscope-lifecycle.csv` — the lifecycle matrix as a spreadsheet-friendly table
  (flag, used/declared locations, sources, owner, expiry, defaults, status, findings).
- API: `GET /api/export?format=json`, `?format=md` or `?format=csv`
  (served with `Content-Disposition: attachment`).

### CLI additions

```bash
flagscope scan . --out report.json   # write the full JSON report to a file
flagscope score fixtures/demo-app    # 0–100 hygiene score + grade + deductions
flagscope cleanup . --out plan.md    # the ordered cleanup checklist as markdown
```

## What's new in v0.2.0

**Hygiene score.** Severity counts describe the debt; a score lets you track it.
`flagscope score` distills the whole report into one number (0–100) and a grade (A–F):
start at 100 and subtract weight × count per finding — F001 −12, F002 −10, F006 −6,
F003 −5, F004 −4, F005 −3 — clamped at 0. Grades: ≥90 A · ≥75 B · ≥60 C · ≥40 D · else F.
Run it before and after a cleanup sprint (or in CI) to see the trend, not just the list.

**Cleanup plan.** `flagscope cleanup` turns findings into an ordered, checkbox-by-checkbox
markdown plan — delete stale declarations, resolve ghost usages, fix default drift, add owners
& expiries, rename zombie flags, un-nest nested checks — ending with a suggested PR title and
verification steps. Every item carries its `file:line`, so it is directly executable.

- CLI: `flagscope score [dir] --json` · `flagscope cleanup [dir] --out <file>`
- API: `GET /api/score` · `GET /api/cleanup`
- UI: **Cleanup** tab — score card + deduction breakdown + copyable plan
- **CSV export** — `⬇ CSV` / `GET /api/export?format=csv` → `flagscope-lifecycle.csv`
