import { Command, CommanderError } from "commander";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scan, DEMO_GOLDEN } from "../engine/index";
import { findingsTable, getVersion, matrixTable, reportToJson, scoreLines, summaryLines } from "../engine/reporter";
import { generateFlagsModule } from "../engine/codegen";
import { computeScore } from "../engine/score";
import { buildCleanupPlan } from "../engine/cleanup";
import { isSeverity, severityRank } from "../engine/types";

class UsageError extends Error {}

function failUsage(message: string): never {
  throw new UsageError(message);
}

/**
 * PATH RULE (hard requirement): every path FlagScope resolves — scan targets,
 * --out and --baseline files — is anchored to the package root via
 * import.meta.url, NEVER process.cwd(), so the CLI behaves identically no
 * matter where it is invoked from. Relative arguments resolve against the
 * FlagScope package directory; pass absolute paths to audit external repos.
 */
const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function resolveUserPath(input: string): string {
  return resolve(PACKAGE_ROOT, input);
}

function resolveScanDir(input: string): string {
  const abs = resolveUserPath(input);
  if (!existsSync(abs)) failUsage(`scan target does not exist: ${input}`);
  if (!statSync(abs).isDirectory()) failUsage(`scan target is not a directory: ${input}`);
  return abs;
}

function resolveOutFile(file: string): string {
  return resolveUserPath(file);
}

function loadBaselineIds(file: string): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolveUserPath(file), "utf8"));
  } catch {
    failUsage(`cannot read baseline file (expected a JSON array of ids or {"ids":[...]}): ${file}`);
  }
  if (Array.isArray(raw)) return raw.map((id) => String(id));
  if (raw && typeof raw === "object" && Array.isArray((raw as { ids?: unknown }).ids)) {
    return (raw as { ids: unknown[] }).ids.map((id) => String(id));
  }
  failUsage(`baseline file format invalid (expected array of ids or {"ids":[...]}): ${file}`);
}

const VERSION = getVersion();

const program = new Command();

program
  .name("flagscope")
  .description(
    "The feature-flag debt auditor for your entire repository — lifecycle matrix, severity-scored findings, CI gate, typed flags codegen.",
  )
  .version(VERSION, "-V, --version", "output the version number")
  .exitOverride();

program.addHelpText(
  "after",
  `
Examples:
  $ flagscope scan .
  $ flagscope scan fixtures/demo-app --json
  $ flagscope scan . --out report.json
  $ flagscope audit . --max-severity high
  $ flagscope audit . --baseline .flagscope-baseline.json
  $ flagscope baseline fixtures/demo-app --out /tmp/fs-baseline.json
  $ flagscope matrix fixtures/demo-app
  $ flagscope codegen . --out src/flags.ts
  $ flagscope score fixtures/demo-app
  $ flagscope score fixtures/demo-app --json
  $ flagscope cleanup fixtures/demo-app --out flag-cleanup-plan.md
  $ flagscope demo

Exit codes:
  0  clean / within gate / demo golden matched
  1  audit gate failed / demo golden mismatch
  2  usage error
`,
);

program
  .command("scan")
  .description("scan a directory and print the flag-debt report (always exits 0)")
  .argument("[dir]", "directory to scan", ".")
  .option("--json", "print the full report as JSON instead of tables")
  .option("--out <file>", "write the report JSON to this file")
  .action((dir: string, opts: { json?: boolean; out?: string }) => {
    const report = scan(resolveScanDir(dir));
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, reportToJson(report));
    }
    if (opts.json) {
      process.stdout.write(reportToJson(report));
      return;
    }
    for (const line of summaryLines(report)) console.log(line);
    console.log("");
    console.log("Findings");
    console.log(findingsTable(report).join("\n"));
    console.log("");
    console.log("Lifecycle matrix");
    console.log(matrixTable(report).join("\n"));
    if (opts.out) console.log(`\nreport written to ${resolveOutFile(opts.out)}`);
  });

program
  .command("audit")
  .description("scan, then exit 1 if any finding at severity >= --max-severity survives the baseline")
  .argument("[dir]", "directory to scan", ".")
  .option("--max-severity <level>", "severity that fails the gate: critical|high|medium|low|info", "high")
  .option("--baseline <file>", "baseline JSON (array of ids or {ids:[...]}) to exclude")
  .action((dir: string, opts: { maxSeverity?: string; baseline?: string }) => {
    const level = opts.maxSeverity ?? "high";
    if (!isSeverity(level)) failUsage(`invalid --max-severity "${level}" (use critical|high|medium|low|info)`);
    const gate = severityRank(level);
    const report = scan(resolveScanDir(dir));
    const baselineIds = new Set<string>(opts.baseline ? loadBaselineIds(opts.baseline) : []);
    const failing = report.findings.filter((f) => severityRank(f.severity) <= gate && !baselineIds.has(f.id));
    if (failing.length > 0) {
      console.log(findingsTable(report, failing).join("\n"));
      console.error(`\n✗ audit gate failed: ${failing.length} finding(s) at severity >= ${level}`);
      process.exitCode = 1;
      return;
    }
    const excluded = report.findings.filter((f) => severityRank(f.severity) <= gate && baselineIds.has(f.id)).length;
    const note = excluded > 0 ? ` (${excluded} excluded by baseline)` : "";
    console.log(
      `✓ audit passed: 0 finding(s) at severity >= ${level}${note} · ${report.stats.total} total finding(s) in report`,
    );
  });

program
  .command("baseline")
  .description("write the current finding ids as a baseline file")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "baseline output path", ".flagscope-baseline.json")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const ids = report.findings.map((f) => f.id).sort();
    const outPath = resolveOutFile(opts.out ?? ".flagscope-baseline.json");
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify({ ids }, null, 2)}\n`);
    console.log(`baseline written: ${outPath} (${ids.length} finding id(s))`);
  });

program
  .command("matrix")
  .description("print the flag lifecycle matrix (flags × lifecycle columns)")
  .argument("[dir]", "directory to scan", ".")
  .action((dir: string) => {
    const report = scan(resolveScanDir(dir));
    console.log(matrixTable(report).join("\n"));
  });

program
  .command("codegen")
  .description("generate a typed FLAGS registry module (flags.ts) from the scan")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "write flags.ts to this file instead of stdout")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const flagsModule = generateFlagsModule(report);
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, flagsModule);
      console.log(`flags.ts written: ${outPath}`);
    } else {
      process.stdout.write(flagsModule);
    }
  });

program
  .command("score")
  .description("compute the 0–100 flag-hygiene score (letter grade + deduction breakdown)")
  .argument("[dir]", "directory to scan", ".")
  .option("--json", "print the FlagScopeScore as JSON")
  .action((dir: string, opts: { json?: boolean }) => {
    const report = scan(resolveScanDir(dir));
    const score = computeScore(report);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(score, null, 2)}\n`);
      return;
    }
    console.log(scoreLines(score).join("\n"));
  });

program
  .command("cleanup")
  .description("print the prioritized flag-cleanup plan (markdown) from the scan")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "write flag-cleanup-plan.md to this file instead of stdout")
  .option("--json", "print the CleanupPlan JSON")
  .action((dir: string, opts: { out?: string; json?: boolean }) => {
    const report = scan(resolveScanDir(dir));
    const plan = buildCleanupPlan(report);
    let outPath: string | null = null;
    if (opts.out) {
      outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, plan.markdown);
    }
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
      return;
    }
    if (outPath) {
      console.log(`cleanup plan written: ${outPath}`);
    } else {
      process.stdout.write(plan.markdown);
    }
  });

program
  .command("demo")
  .description("scan the bundled demo fixture and verify the golden finding counts (exit 1 on mismatch)")
  .action(() => {
    const report = scan(resolveScanDir("fixtures/demo-app"));
    for (const line of summaryLines(report)) console.log(line);
    console.log("");
    console.log(findingsTable(report).join("\n"));
    console.log("");
    const g = DEMO_GOLDEN;
    const byCodeOk = Object.entries(g.byCode).every(([code, n]) => (report.stats.byCode[code] ?? 0) === n);
    const ok =
      report.stats.total === g.findings &&
      report.flags.length === g.flags &&
      report.stats.bySeverity.critical === g.bySeverity.critical &&
      report.stats.bySeverity.high === g.bySeverity.high &&
      report.stats.bySeverity.medium === g.bySeverity.medium &&
      report.stats.bySeverity.low === g.bySeverity.low &&
      report.stats.bySeverity.info === g.bySeverity.info &&
      byCodeOk;
    if (ok) {
      console.log(
        `✓ golden verified: ${g.findings} findings (critical ${g.bySeverity.critical} · high ${g.bySeverity.high} · medium ${g.bySeverity.medium} · low ${g.bySeverity.low} · info ${g.bySeverity.info}) · ${g.flags} flags tracked`,
      );
    } else {
      console.error(
        `✗ golden MISMATCH — expected ${JSON.stringify(g)} got ${JSON.stringify({
          total: report.stats.total,
          flags: report.flags.length,
          bySeverity: report.stats.bySeverity,
          byCode: report.stats.byCode,
        })}`,
      );
    }
    process.exitCode = ok ? 0 : 1;
  });

async function main(): Promise<void> {
  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    if (err instanceof CommanderError) {
      process.exitCode = err.code === "commander.helpDisplayed" || err.code === "commander.version" ? 0 : 2;
      return;
    }
    const message = err instanceof UsageError ? err.message : err instanceof Error ? err.message : String(err);
    console.error(`flagscope: ${message}`);
    process.exitCode = 2;
  }
}

void main();
