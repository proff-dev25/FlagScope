# FlagScope

![license](https://img.shields.io/badge/license-MIT-10b981)
![status](https://img.shields.io/badge/status-beta-orange)
![node](https://img.shields.io/badge/node-%3E%3D20-blue)
![bun](https://img.shields.io/bun-tested-f472b6)
![golden](https://img.shields.io/badge/golden-6%20findings%20%C2%B7%208%20flags-f0abfc)

**The feature-flag lifecycle for your entire repository — and the debt between the lines.**

FlagScope scans a project for feature-flag **usage** (`isEnabled('x')`, `isFeatureEnabled`, `ldClient.variation`, `unleash.isEnabled`, env-style `FEATURE_X` reads), parses every **declaration** source (`flags.json`, `feature-flags.json`, TS literals), and reconciles the two sides into a lifecycle matrix, severity-scored findings, a CI audit gate with baselines, and typed `flags.ts` codegen — from one CLI and one web UI with full parity.

## Why

Feature flags are deferred decisions living in code and config at the same time:

- code checks a flag nobody declared → boots on a silent default, nobody knows it exists
- a flag is declared but never read → dead weight drifting in every dashboard
- no owner, no expiry → "temporary" flags become permanent infrastructure
- flag inside flag → test permutations explode (4 flags = 16 code paths)
- code default ≠ declared default → two sources of truth, nothing fails

FlagScope makes the whole flag lifecycle visible and testable.

## 30-second quickstart

```bash
bun install
bun run cli -- scan fixtures/demo-app           # 6 findings: 1 high / 3 medium / 1 low / 1 info · 8 flags
bun run cli -- matrix fixtures/demo-app         # ASCII ✓/· lifecycle matrix
bun run cli -- audit fixtures/demo-app          # exit 1 — gate works
bun run cli -- baseline fixtures/demo-app --out /tmp/fs.json
bun run cli -- audit fixtures/demo-app --baseline /tmp/fs.json   # exit 0 — within baseline
bun run demo                                    # golden gate — exit 1 on mismatch
PORT=3106 bun src/server/index.ts               # web UI → http://localhost:3106
```

## What you get

- **Lifecycle matrix** — one row per flag: used? declared? owner? description? expiry? default known?
- **Hygiene score & cleanup plan** — a 0–100 score with grade (A–F) and per-finding deductions, plus an ordered, checkbox-by-checkbox cleanup plan (`score` / `cleanup` / Cleanup tab)
- **Findings F001–F006** — stable ids (`F001:FLAG:file:line`), severity-scored (critical → info)
- **CI audit gate** — `audit` exits 1 on any finding ≥ `--max-severity` that isn't excluded by a committed baseline
- **Typed codegen** — `flags.ts` const registry + exhaustive `isFlagEnabled()` helper
- **Web UI** — Matrix (stats + lifecycle table + Analyze any project + Recent scans + export), Findings (severity filters), Cleanup (score + plan), Codegen (copy button), Docs — no build step, no CDNs

## CLI

| Command | Flags | Exit codes |
| --- | --- | --- |
| `scan [dir]` | `--json`, `--out <file>` | 0 / 2 |
| `audit [dir]` | `--max-severity <level>` (default high), `--baseline <file>` | 0 / 1 / 2 |
| `baseline [dir]` | `--out <file>` (default `.flagscope-baseline.json`) | 0 / 2 |
| `matrix [dir]` | — | 0 / 2 |
| `score [dir]` | `--json` | 0 / 2 |
| `cleanup [dir]` | `--out <file>` | 0 / 2 |
| `codegen [dir]` | `--out <file>` | 0 / 2 |
| `demo` | — | 0 / 1 |

## Analyze any project

The web UI's Matrix tab has an **Analyze any project** card: type any project folder path on this machine and press **Analyze** — the same deterministic engine the CLI runs audits that project's flags. **Demo fixture** restores the bundled example at any time.

- API: `POST /api/scan {"path": "/path/to/project"}` · `POST /api/scan/reset`
- CLI parity: `flagscope scan /path/to/project` runs the identical scan

## Pro features

- **Scan history** — the last 8 scans with one-click reopen (`GET /api/history`)
- **Report export** — `⬇ JSON` / `⬇ MD` / `⬇ CSV` downloads (`GET /api/export?format=json|md|csv`)
- **Hygiene score** — `flagscope score` → 0–100 + grade A–F + deduction breakdown (`GET /api/score`)
- **Cleanup plan** — `flagscope cleanup` → ordered markdown checklist with a suggested PR (`GET /api/cleanup`)

## Findings reference

| Code | Severity | Meaning |
| --- | --- | --- |
| F001 | high | Used in code but declared nowhere — boots on a silent default |
| F002 | medium | Declared but never read — stale flag |
| F003 | low | No owner and no expiry — debt nobody owns |
| F004 | medium | Two flags checked in one window — nested-flag explosion |
| F005 | info | Zombie-named (`temp`/`old`/`test`/a year) — permanent-looking debt |
| F006 | medium | Code default ≠ declared default — two sources of truth |

## Learn more

- Full documentation: [`docs/DOCS.md`](docs/DOCS.md) (also served in the UI's Docs tab via `/api/docs`)
- Architecture, the three engineer scenarios (ghost flags, cleanup sprints, CI gates), HTTP API tables and limitations live there.

## Design notes

- **Deterministic** — same input directory ⇒ identical flags, findings, ids and ordering (sorted everywhere).
- **Regex scanners** — usage and declaration extraction are pattern-based, not AST; **F005** (zombie name) can false-positive on innocuous flag names that match `temp`/`old`/`test`/year patterns.
- **`npm run demo`** rescans `fixtures/demo-app` and exits **1** if the golden **6 findings · 8 flags** drift.
- **No build step** — TypeScript runs via tsx; the UI is vanilla HTML/CSS/JS; docs render with a tiny dependency-free Markdown engine.
- **cwd-independent** — every tool-owned path anchors to `import.meta.url`; the CLI behaves identically from any working directory.
- **Provider-free** — audits the repo itself (code + declarations); LaunchDarkly/Unleash adapters are on the roadmap.

## License

MIT © Anik Paul — see [LICENSE](LICENSE).
