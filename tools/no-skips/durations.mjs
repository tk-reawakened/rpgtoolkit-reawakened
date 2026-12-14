// The 1-second test rule (AGENTS.md, owner rule 2026-10-28; epic 28, #1892): ordinary unit tests finish
// in under one second, and a slower test needs a logged exception that says why.
//
// This module parses completion events emitted by the existing progress reporter and matches slow tests
// to the shared exception ledger. It does not run tests or read the ledger itself, so it can be tested
// with synthetic reporter output. Completion events carry the test file, source line, type, and duration;
// paths are normalized relative to the repository root for stable ledger identities and CI annotations.

import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export const SLOW_TEST_MS = 1000;
export const SUMMARY_SLOWEST = 20;

const FINISHED_EVENT = /^test-progress finish (.+)$/u;

/**
 * Reads completed-test events written by `tools/no-skips/progress.mjs`. Paths are normalized
 * relative to the test root, so ledger rows and CI annotations have stable identities.
 *
 * @param {string} text JSON-lines progress records
 * @param {string} root test repository root
 * @returns {{ file: string, line?: number, name: string, ms: number }[]} completed individual tests
 */
export function parseProgressDurations(text, root) {
  let rootPath = resolve(root);
  try {
    rootPath = realpathSync(rootPath);
  } catch {
    // Keep the resolved path when a caller uses a virtual or not-yet-created root.
  }
  const resolvedFiles = new Map();
  const results = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = FINISHED_EVENT.exec(line);
    if (match === null) continue;
    let event;
    try {
      event = JSON.parse(match[1]);
    } catch {
      continue;
    }
    if (
      event === null || typeof event !== "object" ||
      event.type !== "test" || typeof event.file !== "string" ||
      typeof event.name !== "string" || typeof event.duration_ms !== "number" ||
      !Number.isFinite(event.duration_ms) || event.duration_ms < 0
    ) continue;

    const eventPath = isAbsolute(event.file) ? resolve(event.file) : resolve(rootPath, event.file);
    let absoluteFile = resolvedFiles.get(eventPath);
    if (absoluteFile === undefined) {
      try {
        absoluteFile = realpathSync(eventPath);
      } catch {
        absoluteFile = eventPath;
      }
      resolvedFiles.set(eventPath, absoluteFile);
    }
    const file = relative(rootPath, absoluteFile).split(sep).join("/");
    if (file === ".." || file.startsWith("../") || isAbsolute(file)) continue;
    results.push({
      file,
      ...(Number.isInteger(event.line) && event.line > 0 ? { line: event.line } : {}),
      name: event.name,
      ms: event.duration_ms,
    });
  }
  return results;
}

/**
 * Counts individual reporter names so duplicate titles require a source-line identity.
 * @param {{ file: string, name: string }[]} tests
 */
export function durationNameCounts(tests) {
  const counts = new Map();
  for (const test of tests) {
    const key = `${test.file}#${test.name}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function durationLineCounts(tests) {
  const counts = new Map();
  for (const test of tests) {
    if (test.line === undefined) continue;
    const key = `${test.file}:${test.line}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function durationLineNameCounts(tests) {
  const counts = new Map();
  for (const test of tests) {
    if (test.line === undefined) continue;
    const key = `${test.file}:${test.line}#${test.name}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function parseDurationLocation(where) {
  const line = /^(.*):(\d+)(?:#(.*))?$/u.exec(where);
  if (line !== null) {
    return { file: line[1], line: Number(line[2]), name: line[3] ?? null };
  }
  const hash = where.indexOf("#");
  return hash < 0
    ? { file: where, line: null, name: null }
    : { file: where.slice(0, hash), line: null, name: where.slice(hash + 1) };
}

/** Match a unique test title, a uniquely named test at a source line, or a unique test on a source line. */
export function matchesDurationLocation(where, test, nameCounts, lineCounts, lineNameCounts) {
  const location = parseDurationLocation(where);
  if (location.file !== test.file) return false;
  if (location.line !== null) {
    if (test.line !== location.line) return false;
    if (location.name === null) return lineCounts.get(`${location.file}:${location.line}`) === 1;
    return test.name === location.name &&
      lineNameCounts.get(`${location.file}:${location.line}#${location.name}`) === 1;
  }
  const nameKey = `${location.file}#${location.name}`;
  return location.name !== null && test.name === location.name && nameCounts.get(nameKey) === 1;
}

/** Flag a line-only or same-line-name anchor that would ambiguously exempt more than one test. */
export function durationLocationWarnings(tests, ledger) {
  const lineCounts = durationLineCounts(tests);
  const lineNameCounts = durationLineNameCounts(tests);
  const warnings = [];
  for (const entry of ledger.filter((candidate) => candidate.rule === "test-duration")) {
    const location = parseDurationLocation(entry.where);
    if (location.line === null) continue;
    const lineKey = `${location.file}:${location.line}`;
    if (location.name === null && (lineCounts.get(lineKey) ?? 0) > 1) {
      warnings.push(`${entry.rule} ${entry.where}: source line identifies multiple tests; use ${entry.where}#<test name> to name one`);
    } else if (location.name !== null && (lineNameCounts.get(`${lineKey}#${location.name}`) ?? 0) > 1) {
      warnings.push(`${entry.rule} ${entry.where}: source line and test name identify multiple tests; use a unique test title`);
    }
  }
  return warnings;
}

/** Missing completion events must be visible, but never change the test gate. */
export function durationAvailabilityWarning(testCount, completedCount) {
  return testCount > 0 && completedCount === 0
    ? "test duration events are unavailable; duration checks were skipped while existing TAP gates ran"
    : null;
}

/**
 * Decides which tests break the rule. A ledger entry is `{ rule: "test-duration", where, budget, resolution }`
 * (#1896's schema): `where` is `<test file>#<test name>` for a unique title, `<test file>:<line>` for one test
 * on that line, or `<test file>:<line>#<test name>` when several tests share a line; `budget` is the most the
 * test may take, in milliseconds.
 *
 * Findings, in order of severity:
 * - `unlogged`: a test over SLOW_TEST_MS with no ledger entry.
 * - `over-budget`: a logged test over its entry's budget.
 * - `remove`: a logged test that is now under SLOW_TEST_MS, so its entry should be removed.
 *
 * @param {{ file: string, line?: number, name: string, ms: number }[]} tests from parseProgressDurations
 * @param {{ rule: string, where: string, budget: number }[]} ledger the exception ledger's entries
 * @returns {{ kind: string, file: string, line?: number, name: string, ms: number, budget?: number }[]}
 */
export function evaluateDurations(tests, ledger) {
  const entries = ledger.filter((entry) => entry.rule === "test-duration");
  const nameCounts = durationNameCounts(tests);
  const lineCounts = durationLineCounts(tests);
  const lineNameCounts = durationLineNameCounts(tests);
  const findings = [];
  for (const test of tests) {
    const entry = entries.find((candidate) =>
      matchesDurationLocation(candidate.where, test, nameCounts, lineCounts, lineNameCounts),
    );
    if (test.ms > SLOW_TEST_MS && entry === undefined) {
      findings.push({ kind: "unlogged", ...test });
    } else if (entry !== undefined && test.ms > entry.budget) {
      findings.push({ kind: "over-budget", ...test, budget: entry.budget });
    }
  }
  for (const entry of entries) {
    const matched = tests.filter((candidate) =>
      matchesDurationLocation(entry.where, candidate, nameCounts, lineCounts, lineNameCounts),
    );
    if (matched.length > 0 && matched.every((test) => test.ms <= SLOW_TEST_MS)) {
      const test = matched[0];
      findings.push({
        kind: "remove",
        file: test.file,
        ...(test.line === undefined ? {} : { line: test.line }),
        name: test.name,
        ms: test.ms,
        budget: entry.budget,
      });
    }
  }
  return findings;
}

/**
 * The step-summary Markdown and the workflow annotation lines for a shard. Names are escaped so a test name
 * cannot inject a Markdown table cell or an annotation property.
 *
 * @param {{ file: string, line?: number, name: string, ms: number }[]} tests
 * @param {{ kind: string, file: string, line?: number, name: string, ms: number, budget?: number }[]} findings
 */
export function formatDurationReport(tests, findings) {
  const slowest = [...tests].sort((a, b) => b.ms - a.ms).slice(0, SUMMARY_SLOWEST);
  const lines = [
    "### Slowest tests (rule: under 1 s, AGENTS.md)",
    "",
    "| ms | test | file |",
    "| ---: | --- | --- |",
    ...slowest.map((test) => `| ${Math.round(test.ms)} | ${cell(test.name)} | ${cell(test.line ? `${test.file}:${test.line}` : test.file)} |`),
  ];
  if (findings.length > 0) {
    lines.push("", "### Rule findings", "");
    for (const finding of findings) lines.push(`- ${describe(finding)}`);
  }
  // Unlogged tests are listed in the summary only: one annotation per slow test would flood the Files tab.
  // Annotations are for logged exceptions that need attention.
  const annotations = findings.filter((finding) => finding.kind !== "unlogged").map((finding) => annotation(finding));
  return { markdown: `${lines.join("\n")}\n`, annotations };
}

/** One line a reader can act on; `kind` says what to do. */
export function describe(finding) {
  const took = `${Math.round(finding.ms)} ms`;
  const location = finding.line ? `${finding.file}:${finding.line}` : finding.file;
  const where = location && location !== finding.name ? ` (${location})` : "";
  switch (finding.kind) {
    case "unlogged":
      return `${finding.name}${where} took ${took}; log an exception with its reason in the exception ledger (#1896) or make it faster.`;
    case "over-budget":
      return `${finding.name}${where} took ${took}, over its ledger budget of ${finding.budget} ms.`;
    case "remove":
      return `${finding.name}${where} now takes ${took}; remove its ledger entry.`;
    default:
      return `${finding.name}${where}: ${took}`;
  }
}

function annotation(finding) {
  // A GitHub annotation message: the newlines and percent signs are escaped (workflow command syntax).
  const message = describe(finding).replace(/%/gu, "%25").replace(/\r/gu, "%0D").replace(/\n/gu, "%0A");
  const file = finding.file.replace(/%/gu, "%25").replace(/:/gu, "%3A").replace(/,/gu, "%2C");
  const line = Number.isInteger(finding.line) && finding.line > 0 ? `,line=${finding.line}` : "";
  return `::warning file=${file}${line}::${message}`;
}


function cell(text) {
  return String(text).replace(/\|/gu, "\\|").replace(/\r?\n/gu, " ");
}
