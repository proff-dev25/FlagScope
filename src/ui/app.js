/* FlagScope UI — vanilla SPA. No build step, no CDNs, no dependencies.
 * Tabs: Matrix | Findings | Cleanup | Codegen | Docs.
 * Tab data is lazy-loaded on first open and cached in memory.
 */
(() => {
  "use strict";

  // Spec helper: every API call carries the XTransformPort marker.
  const api = (p, opts) =>
    fetch(p + (p.includes("?") ? "&" : "?") + "XTransformPort=" + window.XT_PORT, opts).then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });

  const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  const FILTERS = ["all", "critical", "high", "medium", "low", "info"];

  const state = {
    report: null,
    codegen: null,
    score: null,
    cleanup: null,
    history: null,
    docs: null,
    filter: "all",
    loaded: { matrix: false, findings: false, cleanup: false, codegen: false, docs: false },
  };

  const $ = (sel) => document.querySelector(sel);
  const panes = {
    matrix: $("#pane-matrix"),
    findings: $("#pane-findings"),
    cleanup: $("#pane-cleanup"),
    codegen: $("#pane-codegen"),
    docs: $("#pane-docs"),
    creator: $("#pane-creator") /* __creator_tab_support__ */,
  };
  const errorBanner = $("#error-banner");

  const esc = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  function showError(on) {
    errorBanner.classList.toggle("hidden", !on);
  }

  function setVersion(v) {
    const badge = $("#version-badge");
    if (badge && v) badge.textContent = "v" + v;
  }

  const SKELETON_DASH =
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton" style="height:260px"></div>';
  const SKELETON_LIST =
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>';
  const SKELETON_PRE = '<div class="skeleton" style="height:320px"></div>';

  function worstSeverity(row, findingsById) {
    let worst = null;
    for (const id of row.findings) {
      const f = findingsById.get(id);
      if (f && (worst === null || SEV_RANK[f.severity] < SEV_RANK[worst])) worst = f.severity;
    }
    return worst;
  }

  function statCard(cls, label, value) {
    return (
      '<div class="card stat ' + cls + '">' +
      '<div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-value">' + esc(value) + '</div></div>'
    );
  }

  // ── Matrix (dashboard) ──────────────────────────────────────
  function renderMatrix(report) {
    const s = report.stats;
    const byCode = s.byCode || {};
    const findingsById = new Map(report.findings.map((f) => [f.id, f]));
    const mark = (on) => (on ? '<span class="mark-on">✓</span>' : '<span class="mark-off">·</span>');

    const rows = report.flags
      .map((row) => {
        const worst = worstSeverity(row, findingsById);
        const status = worst
          ? '<span class="chip ' + worst + '"><span class="dot"></span>' + worst + '</span>'
          : '<span class="chip pass">✓ pass</span>';
        return (
          "<tr>" +
          '<td class="key">' + esc(row.flag) + "</td>" +
          '<td class="center">' + mark(row.used) + "</td>" +
          '<td class="center">' + mark(row.declared) + "</td>" +
          '<td class="center">' + mark(row.hasOwner) + "</td>" +
          '<td class="center">' + mark(row.hasDescription) + "</td>" +
          '<td class="center">' + mark(row.hasExpiry) + "</td>" +
          '<td class="center">' + mark(row.defaultKnown) + "</td>" +
          "<td>" + status + "</td>" +
          "</tr>"
        );
      })
      .join("");

    panes.matrix.innerHTML =
      '<div class="toolbar">' +
      "<div>" +
      '<h2 class="h-title">Matrix</h2>' +
      '<div class="subtle">scanned ' + esc(report.meta.dir) + " · " + report.meta.filesScanned +
      " files · " + report.flags.length + " flags tracked</div>" +
      "</div>" +
      '<button class="btn" id="rescan" type="button">↻ Re-scan</button>' +
      '<button class="btn ghost" id="export-json" type="button" title="Download the current report as JSON">⬇ JSON</button>' +
      '<button class="btn ghost" id="export-md" type="button" title="Download the current report as Markdown">⬇ MD</button>' +
      '<button class="btn ghost" id="export-csv" type="button" title="Download the lifecycle matrix as CSV">⬇ CSV</button>' +
      "</div>" +
      '<div class="card target-card">' +
      '<h3 class="card-title">Analyze any project</h3>' +
      '<div class="subtle" style="margin-bottom:8px">Point FlagScope at any project folder on this machine (absolute path, or relative to the FlagScope root) to audit its feature-flag debt — same engine as the CLI.</div>' +
      '<div class="target-row">' +
      '<input id="target-path" class="target-input" type="text" spellcheck="false" placeholder="/home/z/my-project/devtools/pageproof" aria-label="Project folder to analyze" />' +
      '<button class="btn" id="analyze" type="button">Analyze</button>' +
      '<button class="btn ghost" id="scan-demo" type="button" title="Return to the bundled demo fixture">Demo fixture</button>' +
      "</div>" +
      '<div id="target-status" class="subtle" role="status"></div>' +
      "</div>" +
      '<div class="card" id="history-card">' +
      '<h3 class="card-title">Recent scans</h3>' +
      '<div class="subtle" style="margin-bottom:8px">The last scans across every target — click one to reopen its full report.</div>' +
      '<div id="history-list" class="history-list"><div class="subtle">loading…</div></div>' +
      "</div>" +
      '<div class="stats">' +
      statCard("", "Total flags", report.flags.length) +
      statCard("critical", "Ghost", byCode.F001 ?? 0) +
      statCard("high", "Stale", byCode.F002 ?? 0) +
      statCard("medium", "Unowned", byCode.F003 ?? 0) +
      "</div>" +
      '<div class="card">' +
      '<h3 class="card-title">Lifecycle matrix</h3>' +
      '<div class="scroll-x">' +
      '<table class="matrix">' +
      "<thead><tr>" +
      "<th>FLAG</th>" +
      '<th class="center">USED</th>' +
      '<th class="center">DECLARED</th>' +
      '<th class="center">OWNER</th>' +
      '<th class="center">DESC</th>' +
      '<th class="center">EXPIRY</th>' +
      '<th class="center">DEFAULT</th>' +
      "<th>STATUS</th>" +
      "</tr></thead>" +
      "<tbody>" + rows + "</tbody>" +
      "</table></div></div>";

    const btn = $("#rescan");
    if (btn) btn.addEventListener("click", onRescan);
    const analyze = $("#analyze");
    if (analyze) analyze.addEventListener("click", onAnalyze);
    const demo = $("#scan-demo");
    if (demo) demo.addEventListener("click", onScanDemo);
    const input = $("#target-path");
    if (input) input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") onAnalyze();
    });
    bindExportButtons();
    loadHistory();
  }

  // ── Export (report download: JSON / Markdown) ───────────────
  async function downloadExport(format) {
    const res = await fetch("/api/export?format=" + format + "&XTransformPort=" + window.XT_PORT);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download =
      format === "md" ? "flagscope-report.md" : format === "csv" ? "flagscope-lifecycle.csv" : "flagscope-report.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function bindExportButtons() {
    const bind = (id, format) => {
      const btn = $(id);
      if (!btn) return;
      btn.addEventListener("click", async () => {
        const label = btn.textContent;
        btn.disabled = true;
        btn.textContent = "…";
        try {
          await downloadExport(format);
          btn.textContent = "✓ downloaded";
        } catch (err) {
          btn.textContent = "✗ failed";
          showError(true);
        } finally {
          setTimeout(() => {
            btn.textContent = label;
            btn.disabled = false;
          }, 1500);
        }
      });
    };
    bind("#export-json", "json");
    bind("#export-md", "md");
    bind("#export-csv", "csv");
  }

  // ── Recent scans (history) ──────────────────────────────────
  function renderHistory(entries) {
    const list = $("#history-list");
    if (!list) return;
    if (!entries || entries.length === 0) {
      list.innerHTML = '<div class="subtle">no scans recorded yet</div>';
      return;
    }
    list.innerHTML = entries
      .map((e) => {
        const t = String(e.at || "").replace("T", " ").slice(0, 19);
        return (
          '<button class="history-item" data-id="' + e.id + '" type="button">' +
          '<span class="history-target">' + esc(e.target) + "</span>" +
          '<span class="history-meta">' + esc(t) + " · " + esc(e.summary) + "</span>" +
          "</button>"
        );
      })
      .join("");
    list.querySelectorAll(".history-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const entry = (state.history ?? []).find((x) => String(x.id) === btn.dataset.id);
        if (!entry) return;
        applyReport(entry.report);
        const status = $("#target-status");
        if (status) status.textContent = "✓ restored scan #" + entry.id + " — " + entry.target;
      });
    });
  }

  async function loadHistory() {
    try {
      const data = await api("/api/history");
      state.history = data.entries ?? [];
      renderHistory(state.history);
    } catch (err) {
      // history is a pro feature — never break the dashboard over it
    }
  }

  function applyReport(report) {
    state.report = report;
    state.loaded.matrix = true;
    state.loaded.findings = true;
    // Codegen output depends on the report — invalidate the cache.
    state.codegen = null;
    state.loaded.codegen = false;
    // Score + cleanup depend on the report too — same cache invalidation.
    state.score = null;
    state.cleanup = null;
    state.loaded.cleanup = false;
    setVersion(report.meta.version);
    renderMatrix(report);
    renderFindings(report);
    loadHistory();
  }

  async function scanTarget(body, statusText) {
    const analyze = $("#analyze");
    const demo = $("#scan-demo");
    const status = $("#target-status");
    if (analyze) analyze.disabled = true;
    if (demo) demo.disabled = true;
    if (status) status.textContent = statusText;
    try {
      const report = await api("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      applyReport(report);
      if (status) status.textContent = "✓ scanned " + report.meta.dir + " — " + report.stats.total + " finding(s)";
      showError(false);
    } catch (err) {
      if (status) status.textContent = "✗ " + (err && err.message ? err.message : "scan failed");
      showError(true);
    } finally {
      if (analyze) analyze.disabled = false;
      if (demo) demo.disabled = false;
    }
  }

  async function onAnalyze() {
    const input = $("#target-path");
    const path = input && input.value ? input.value.trim() : "";
    if (!path) {
      const status = $("#target-status");
      if (status) status.textContent = "✗ enter a project folder path first";
      return;
    }
    await scanTarget({ path }, "scanning…");
  }

  async function onScanDemo() {
    const input = $("#target-path");
    if (input) input.value = "";
    const status = $("#target-status");
    if (status) status.textContent = "restoring demo fixture…";
    const analyze = $("#analyze");
    const demo = $("#scan-demo");
    if (analyze) analyze.disabled = true;
    if (demo) demo.disabled = true;
    try {
      const report = await api("/api/scan/reset", { method: "POST" });
      applyReport(report);
      if (status) status.textContent = "✓ demo fixture restored — " + report.stats.total + " finding(s)";
      showError(false);
    } catch (err) {
      if (status) status.textContent = "✗ " + (err && err.message ? err.message : "reset failed");
      showError(true);
    } finally {
      if (analyze) analyze.disabled = false;
      if (demo) demo.disabled = false;
    }
  }

  async function onRescan() {
    const btn = $("#rescan");
    if (btn) btn.disabled = true;
    try {
      const report = await api("/api/scan", { method: "POST" });
      applyReport(report);
      showError(false);
    } catch (err) {
      showError(true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ── Findings ────────────────────────────────────────────────
  function renderFindings(report) {
    const counts = report.stats.bySeverity;
    const chips = FILTERS.map((f) => {
      const label = f === "all" ? "All" : f.charAt(0).toUpperCase() + f.slice(1);
      const n = f === "all" ? report.findings.length : counts[f] ?? 0;
      return (
        '<button class="filter-chip ' + (state.filter === f ? "active" : "") +
        '" data-filter="' + f + '" type="button">' + label + " (" + n + ")</button>"
      );
    }).join("");

    const list = report.findings.filter((f) => state.filter === "all" || f.severity === state.filter);
    const cards = list.length
      ? list
          .map(
            (f) =>
              '<div class="finding">' +
              '<div class="finding-head">' +
              '<span class="code-chip ' + f.severity + '">' + esc(f.code) + "</span>" +
              '<span class="finding-title">' + esc(f.title) + "</span>" +
              "</div>" +
              '<div class="finding-msg">' + esc(f.message) + "</div>" +
              '<div class="finding-loc">' + (f.file ? esc(f.file) + ":" + (f.line ?? 0) : "—") + "</div>" +
              '<div class="finding-fix"><span class="arrow">→ Fix:</span> ' + esc(f.fix) + "</div>" +
              "</div>",
          )
          .join("")
      : '<div class="empty">No ' +
        (state.filter === "all" ? "" : esc(state.filter) + " ") +
        "findings — the flag registry is clean at this severity. 🎉</div>";

    panes.findings.innerHTML =
      '<h2 class="h-title">Findings</h2>' +
      '<div class="filters">' + chips + "</div>" +
      cards;

    panes.findings.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.filter = chip.dataset.filter;
        if (state.report) renderFindings(state.report);
      });
    });
  }

  // ── Codegen ─────────────────────────────────────────────────
  function renderCodegen(data) {
    panes.codegen.innerHTML =
      '<div class="toolbar">' +
      "<div>" +
      '<h2 class="h-title">Codegen</h2>' +
      '<div class="subtle">' + esc(data.file) +
      " — typed FLAGS registry + isFlagEnabled() helper generated from the scan</div>" +
      "</div>" +
      '<button class="btn ghost" id="copy-schema" type="button">⧉ Copy</button>' +
      "</div>" +
      '<pre class="code" id="schema-pre">' + esc(data.content) + "</pre>";

    const btn = $("#copy-schema");
    if (btn) {
      btn.addEventListener("click", async () => {
        const text = data.content;
        let ok = false;
        try {
          await navigator.clipboard.writeText(text);
          ok = true;
        } catch (err) {
          // textarea fallback for non-secure contexts
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          try {
            ok = document.execCommand("copy");
          } catch (err2) {
            ok = false;
          }
          ta.remove();
        }
        btn.textContent = ok ? "✓ Copied" : "✗ Copy failed";
        setTimeout(() => {
          btn.textContent = "⧉ Copy";
        }, 1600);
      });
    }
  }

  // ── Cleanup (hygiene score + cleanup plan) ──────────────────
  const SEV_FOR_CODE = { F001: "high", F002: "medium", F003: "low", F004: "medium", F005: "info", F006: "medium" };
  const GRADE_CHIP = { A: "pass", B: "pass", C: "medium", D: "high", F: "critical" };

  function renderCleanup(score, plan) {
    const b = score.breakdown;
    const gradeCls = GRADE_CHIP[score.grade] ?? "pass";
    const deductionRows = score.deductions.length
      ? score.deductions
          .map(
            (d) =>
              '<div class="deduction">' +
              '<span class="code-chip ' + (SEV_FOR_CODE[d.code] ?? "info") + '">' + esc(d.code ?? "?") + "</span>" +
              '<span class="deduction-reason">' + esc(d.reason) + " × " + d.count + "</span>" +
              '<span class="deduction-total">−' + d.total + "</span>" +
              "</div>",
          )
          .join("")
      : '<div class="empty">No deductions — perfect flag hygiene. 🎉</div>';

    panes.cleanup.innerHTML =
      '<div class="toolbar">' +
      "<div>" +
      '<h2 class="h-title">Hygiene score &amp; cleanup plan</h2>' +
      '<div class="subtle">scanned ' + esc(score.meta.dir) + " · FlagScope v" + esc(score.meta.version) +
      " · score = 100 − weight × count per finding code</div>" +
      "</div>" +
      "</div>" +
      '<div class="card score-card">' +
      '<div class="score-row">' +
      '<span class="score-value grade-' + String(score.grade).toLowerCase() + '">' + score.score + "</span>" +
      '<span class="score-caption">/100</span>' +
      '<span class="chip ' + gradeCls + '"><span class="dot"></span>grade ' + esc(score.grade) + "</span>" +
      "</div>" +
      '<div class="subtle" style="margin-top:8px">weights: F001 −12 · F002 −10 · F006 −6 · F003 −5 · F004 −4 · F005 −3 · ' +
      "descriptions " + b.withDescription + " · ghost " + b.ghost + " · stale " + b.stale + "</div>" +
      '<div class="deductions">' + deductionRows + "</div>" +
      "</div>" +
      '<div class="stats">' +
      statCard("", "Flags", b.flags) +
      statCard("medium", "Findings", b.findings) +
      statCard("", "Owned", b.owned) +
      statCard("", "With expiry", b.withExpiry) +
      "</div>" +
      '<div class="card">' +
      '<div class="card-head">' +
      '<h3 class="card-title">' + esc(plan.file) + " — " + plan.groups.length + " group(s)</h3>" +
      '<button class="btn ghost" id="copy-cleanup" type="button">⧉ Copy</button>' +
      "</div>" +
      '<pre class="code" id="cleanup-pre">' + esc(plan.markdown) + "</pre>" +
      "</div>";

    bindCopyButton("#copy-cleanup", plan.markdown);
  }

  // Copy-to-clipboard wired exactly like the codegen button: Clipboard API first,
  // textarea fallback for non-secure contexts, feedback text on the button.
  async function bindCopyButton(sel, text) {
    const btn = $(sel);
    if (!btn) return;
    btn.addEventListener("click", async () => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch (err) {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          ok = document.execCommand("copy");
        } catch (err2) {
          ok = false;
        }
        ta.remove();
      }
      btn.textContent = ok ? "✓ Copied" : "✗ Copy failed";
      setTimeout(() => {
        btn.textContent = "⧉ Copy";
      }, 1600);
    });
  }

  // ── Docs ────────────────────────────────────────────────────
  function renderDocs(data) {
    panes.docs.innerHTML = '<div class="docs">' + data.html + "</div>";
  }

  // ── tab loading (lazy, cached) ──────────────────────────────
  async function loadTab(tab) {
    if (tab === "creator") { state.loaded.creator = true; return; } /* __creator_tab_support__ */
    if (state.loaded[tab]) return;
    const pane = panes[tab];
    pane.innerHTML =
      tab === "matrix" || tab === "cleanup"
        ? SKELETON_DASH
        : tab === "codegen"
          ? SKELETON_PRE
          : SKELETON_LIST;
    try {
      if (tab === "matrix" || tab === "findings") {
        const report = state.report ?? (await api("/api/report"));
        state.report = report;
        setVersion(report.meta.version);
        if (tab === "matrix") renderMatrix(report);
        else renderFindings(report);
      } else if (tab === "cleanup") {
        if (!state.score || !state.cleanup) {
          const [score, plan] = await Promise.all([api("/api/score"), api("/api/cleanup")]);
          state.score = score;
          state.cleanup = plan;
        }
        renderCleanup(state.score, state.cleanup);
      } else if (tab === "codegen") {
        if (!state.codegen) state.codegen = await api("/api/codegen");
        renderCodegen(state.codegen);
      } else {
        const data = state.docs ?? (await api("/api/docs"));
        state.docs = data;
        renderDocs(data);
      }
      state.loaded[tab] = true;
      showError(false);
    } catch (err) {
      pane.innerHTML = '<div class="empty">Could not load this tab.</div>';
      showError(true);
    }
  }

  function switchTab(tab) {
    document.querySelectorAll(".tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
      b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false");
    });
    Object.entries(panes).forEach(([name, el]) => el.classList.toggle("hidden", name !== tab));
    loadTab(tab);
  }

  document.querySelectorAll(".tab").forEach((b) => {
    b.addEventListener("click", () => switchTab(b.dataset.tab));
  });

  switchTab("matrix");
})();
