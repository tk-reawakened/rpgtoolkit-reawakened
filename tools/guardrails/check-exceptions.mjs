import { appendFileSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve, sep, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import {
  durationLineCounts,
  durationLineNameCounts,
  durationNameCounts,
  matchesDurationLocation,
  parseDurationLocation,
  SLOW_TEST_MS,
} from "../no-skips/durations.mjs";

let typescript;
try {
  typescript = await import("typescript");
} catch {
  // The advisory checker also runs in dependency-free CI defer jobs.
  typescript = null;
}

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(here, "../..");
const G_RULE = /^G[1-7]$/u;
const RULE = /^(?:G[1-7]|[a-z][a-z0-9-]*)$/u;
const TEST_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs"]);
const SKIP_DIRECTORIES = new Set([".git", "node_modules", "dist", "fixtures", "fixture", "__fixtures__"]);
const SKIP_FILES = new Set([
  "tools/eslint-plugin-guardrails/index.js",
  "tools/provenance/test/provenance.test.mjs",
  "tools/guardrails/test/check-exceptions.test.mjs",
]);

/** The sole validator for decoded exception-ledger JSON. */
export function validateExceptionLedger(value) {
  const warnings = [];
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { entries: [], warnings: ["$: expected an object"] };
  }
  if (value.version !== 1) return { entries: [], warnings: ["$.version: expected 1"] };
  if (!Array.isArray(value.entries)) {
    warnings.push("$.entries: expected an array");
    return { entries: [], warnings };
  }

  const entries = [];
  const seen = new Set();
  value.entries.forEach((entry, index) => {
    const prefix = `$.entries[${index}]`;
    const rowWarnings = [];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      warnings.push(`${prefix}: expected an object`);
      return;
    }

    if (typeof entry.rule !== "string" || !RULE.test(entry.rule)) {
      rowWarnings.push(`${prefix}.rule: expected G1-G7 or a lowercase rule id`);
    }
    if (typeof entry.where !== "string" || entry.where.trim() === "") {
      rowWarnings.push(`${prefix}.where: expected a non-empty relative location`);
    } else if (isAbsolute(entry.where) || win32.isAbsolute(entry.where) || /^[A-Za-z]:/u.test(entry.where) || entry.where.includes("\\") || entry.where.split(/[/:#]/u).includes("..")) {
      rowWarnings.push(`${prefix}.where: location must be relative and must not traverse directories`);
    }
    if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
      rowWarnings.push(`${prefix}.reason: expected a non-empty explanation`);
    }
    if (entry.budget !== null && (typeof entry.budget !== "number" || !Number.isFinite(entry.budget) || entry.budget <= 0)) {
      rowWarnings.push(`${prefix}.budget: expected a positive finite number or null`);
    }
    if (entry.rule === "test-duration" && (typeof entry.budget !== "number" || entry.budget <= 1000)) {
      rowWarnings.push(`${prefix}.budget: test-duration exceptions need a finite limit greater than 1000 ms`);
    }
    if (entry.rule !== undefined && entry.rule !== "test-duration" && !("budget" in entry)) {
      rowWarnings.push(`${prefix}.budget: required; use null when the rule is not measurable`);
    }

    const resolution = entry.resolution;
    if (resolution === null || typeof resolution !== "object" || Array.isArray(resolution)) {
      rowWarnings.push(`${prefix}.resolution: expected one resolution object`);
    } else if (typeof resolution.enhancement === "string" && /^#\d+$/u.test(resolution.enhancement)) {
      if (Object.keys(resolution).length !== 1) {
        rowWarnings.push(`${prefix}.resolution: enhancement must be the only resolution variant`);
      }
    } else if (
      typeof resolution.permanent === "string" && resolution.permanent.trim() !== "" &&
      typeof resolution.adr === "string" && /^ADR-\d{4}$/u.test(resolution.adr)
    ) {
      if (Object.keys(resolution).length !== 2) {
        rowWarnings.push(`${prefix}.resolution: permanent must contain only permanent and adr`);
      }
    } else {
      rowWarnings.push(`${prefix}.resolution: expected exactly { enhancement: "#N" } or { permanent, adr: "ADR-NNNN" }`);
    }

    if (typeof entry.rule === "string" && typeof entry.where === "string") {
      const key = `${entry.rule}\u0000${entry.where}`;
      if (seen.has(key)) rowWarnings.push(`${prefix}.where: duplicates an earlier ${entry.rule} location`);
      else if (rowWarnings.length === 0) seen.add(key);
    }
    warnings.push(...rowWarnings);
    if (rowWarnings.length === 0) {
      entries.push({
        rule: entry.rule,
        where: entry.where,
        reason: entry.reason.trim(),
        budget: entry.budget,
        resolution: { ...entry.resolution },
      });
    }
  });
  return { entries, warnings };
}

/** Read and validate one untyped JSON boundary. Invalid rows are excluded; callers decide how to report warnings. */
export function readExceptionLedger(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { entries: [], warnings: [`${file}: cannot read exception ledger: ${error.message}`] };
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { entries: [], warnings: [`${file}: invalid JSON: ${error.message}`] };
  }
  const result = validateExceptionLedger(value);
  return { ...result, warnings: result.warnings.map((warning) => `${file}:${warning}`) };
}

/** Find real G1-G7 exception markers in source files, excluding fixtures and marker examples. */
export function scanGuardrailMarkers(root, entries) {
  const markers = [];
  const warnings = [];
  if (typescript === null) {
    warnings.push("TypeScript parser unavailable; guardrail marker scanning was skipped");
    return { markers, warnings };
  }
  const roots = ["packages", "tools"].map((directory) => resolve(root, directory));
  let adrNames = new Set();
  try {
    adrNames = new Set(readdirSync(resolve(root, "docs/adr")));
  } catch {
    // The missing approval directory is reported against each marker below.
  }
  const adrApprovals = new Map();
  for (const directory of roots) {
    let stats;
    try {
      stats = statSync(directory);
    } catch {
      continue;
    }
    if (!stats.isDirectory()) continue;
    walk(directory, (file) => {
      const relativeFile = relative(root, file).split(sep).join("/");
      if (SKIP_FILES.has(relativeFile) || !TEST_EXTENSIONS.has(extname(file))) return;
      const source = readFileSync(file, "utf8");
      for (const comment of sourceComments(source)) {
        const markerPattern = /guardrail-exception:\s*(G[1-7])\s+(ADR-\d{4})/gu;
        let match;
        while ((match = markerPattern.exec(comment.text)) !== null) {
          const markerOffset = comment.offset + match.index;
          const line = source.slice(0, markerOffset).split("\n").length;
          markers.push({ rule: match[1], adr: match[2], file: relativeFile, line });
        }
      }
    });
  }

  for (const marker of markers) {
    const adrPrefix = `${marker.adr.slice(4)}-`;
    const adrName = [...adrNames].find((name) => name.startsWith(adrPrefix) && name.endsWith(".md"));
    if (adrName === undefined) {
      warnings.push(`${marker.rule} ${marker.file}:${marker.line}: approving ${marker.adr} ADR does not exist in docs/adr`);
    } else {
      const cacheKey = `${marker.adr}:${marker.rule}`;
      let approved = adrApprovals.get(cacheKey);
      if (approved === undefined) {
        const adrText = readFileSync(resolve(root, "docs/adr", adrName), "utf8");
        const statusAccepted = /^\s*\*\s+\*\*Status:\*\*\s*(?:Accepted|Approved)\b/imu.test(adrText);
        const approvalMarker = new RegExp(
          `^\\s*\\*\\s+\\*\\*Guard-rail exception:\\*\\*[^\\r\\n]*guardrail-exception:\\s*${marker.rule}\\s+${marker.adr}\\b`,
          "imu",
        ).test(adrText);
        approved = statusAccepted && approvalMarker;
        adrApprovals.set(cacheKey, approved);
      }
      if (!approved) {
        warnings.push(`${marker.rule} ${marker.file}:${marker.line}: ${marker.adr} does not record an accepted guardrail exception for this marker`);
      }
    }
    const matching = entries.some((entry) =>
      entry.rule === marker.rule &&
      entry.where === `${marker.file}:${marker.line}` &&
      (entry.resolution.enhancement !== undefined || entry.resolution.adr === marker.adr),
    );
    if (!matching) {
      warnings.push(`${marker.rule} ${marker.file}:${marker.line}: inline ${marker.adr} marker has no matching ledger entry`);
    }
  }
  for (const entry of entries.filter((candidate) => G_RULE.test(candidate.rule))) {
    const [file, lineText] = splitLineAnchor(entry.where);
    const matching = lineText !== null && markers.some((marker) =>
      marker.rule === entry.rule && marker.file === file && Number(lineText) === marker.line &&
      (entry.resolution.enhancement !== undefined || entry.resolution.adr === marker.adr),
    );
    if (!matching) warnings.push(`${entry.rule} ${entry.where}: no longer has its exact inline guardrail marker; remove the ledger row`);
  }
  return { markers, warnings };
}

/** Extract comments from parsed JavaScript/TypeScript so strings and regex literals cannot hide them. */
function sourceComments(source) {
  const sourceFile = typescript.createSourceFile(
    "guardrails-source.tsx",
    source,
    typescript.ScriptTarget.Latest,
    true,
    typescript.ScriptKind.TSX,
  );
  const comments = [];
  const seen = new Set();
  const visit = (node) => {
    for (const position of [node.getFullStart(), node.getEnd()]) {
      const ranges = [
        ...(typescript.getLeadingCommentRanges(source, position) ?? []),
        ...(typescript.getTrailingCommentRanges(source, position) ?? []),
      ];
      for (const range of ranges) {
        const key = `${range.pos}:${range.end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const offset = range.pos + 2;
        const end = range.kind === typescript.SyntaxKind.MultiLineCommentTrivia
          ? range.end - 2
          : range.end;
        comments.push({ text: source.slice(offset, end), offset });
      }
    }
    typescript.forEachChild(node, visit);
  };
  visit(sourceFile);
  return comments;
}

/** Compare enhancement rows to the read-only GitHub issue API; API failures never change repository-local results. */
export async function inspectEnhancementIssues(entries, options = {}) {
  const enhancementEntries = entries.filter((entry) => entry.resolution.enhancement !== undefined);
  const issueNumbers = [...new Set(enhancementEntries.map((entry) => entry.resolution.enhancement.slice(1)))];
  if (issueNumbers.length === 0) return { statuses: new Map(), warnings: [] };

  const token = options.token;
  const repository = options.repository;
  if (!token) {
    return { statuses: new Map(), warnings: ["GitHub issue status is unknown (GITHUB_TOKEN is unavailable)"] };
  }
  if (typeof repository !== "string" || !/^[\w.-]+\/[\w.-]+$/u.test(repository)) {
    return { statuses: new Map(), warnings: ["GitHub issue status is unknown (GITHUB_REPOSITORY is unavailable or invalid)"] };
  }

  const [owner, name] = repository.split("/");
  const fields = issueNumbers.map((number, index) => `i${index}: issue(number: ${number}) { state labels(first: 100) { nodes { name } } }`);
  const query = `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${fields.join(" ")} } }`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 5000;
  const controller = new AbortController();
  let timeoutHandle;
  let timedOut = false;
  const request = (async () => {
    const response = await fetchImpl("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ query }),
      signal: controller.signal,
    });
    if (!response.ok) return { kind: "http", status: response.status };
    try {
      return { kind: "payload", payload: await response.json() };
    } catch {
      return { kind: "invalid-json" };
    }
  })();
  const timeout = new Promise((resolve) => {
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
      resolve({ kind: "timeout" });
    }, timeoutMs);
  });
  let outcome;
  try {
    outcome = await Promise.race([request, timeout]);
  } catch (error) {
    return { statuses: new Map(), warnings: [`GitHub issue status is unknown (API request failed: ${error.message})`] };
  } finally {
    clearTimeout(timeoutHandle);
  }
  if (timedOut || outcome.kind === "timeout") {
    return { statuses: new Map(), warnings: [`GitHub issue status is unknown (API request timed out after ${timeoutMs} ms)`] };
  }
  if (outcome.kind === "http") {
    return { statuses: new Map(), warnings: [`GitHub issue status is unknown (API returned HTTP ${outcome.status})`] };
  }
  if (outcome.kind === "invalid-json") {
    return { statuses: new Map(), warnings: ["GitHub issue status is unknown (API returned invalid JSON)"] };
  }
  const payload = outcome.payload;
  const statuses = new Map();
  const warnings = [];
  if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
    warnings.push("GitHub issue status is partially unknown (GraphQL returned errors)");
  }
  const issues = payload?.data?.repository;
  if (issues === null || typeof issues !== "object") {
    return { statuses, warnings: [...warnings, "GitHub issue status is unknown (repository response is missing)"] };
  }
  issueNumbers.forEach((number, index) => {
    const issue = issues[`i${index}`];
    if (issue === null || typeof issue !== "object" || (issue.state !== "OPEN" && issue.state !== "CLOSED")) {
      warnings.push(`#${number}: issue is missing or its status could not be read`);
      return;
    }
    const labels = Array.isArray(issue.labels?.nodes)
      ? issue.labels.nodes.filter((label) => typeof label?.name === "string").map((label) => label.name)
      : [];
    statuses.set(`#${number}`, { state: issue.state, labels });
    if (!labels.includes("enhancement")) warnings.push(`#${number}: enhancement resolution must target an issue labelled enhancement`);
  });
  return { statuses, warnings };
}

/** Match closed enhancement tickets against the measured break, even while it remains within budget. */
export function closedEnhancementWarnings(entries, tests, statuses) {
  const warnings = [];
  const nameCounts = durationNameCounts(tests);
  const lineCounts = durationLineCounts(tests);
  const lineNameCounts = durationLineNameCounts(tests);
  for (const entry of entries) {
    if (entry.rule !== "test-duration" || entry.resolution.enhancement === undefined) continue;
    const stillBroken = tests.some((test) =>
      test.ms > SLOW_TEST_MS && matchesDurationLocation(entry.where, test, nameCounts, lineCounts, lineNameCounts),
    );
    const status = statuses.get(entry.resolution.enhancement);
    if (stillBroken && status?.state === "CLOSED") {
      warnings.push(`${entry.rule} ${entry.where}: ${entry.resolution.enhancement} is closed while the measured break persists; reopen it or create a replacement`);
    }
  }
  return warnings;
}

/** Warn if a closed enhancement still has its exact, approved inline guardrail marker. */
export function closedGuardrailMarkerWarnings(entries, markers, statuses) {
  const warnings = [];
  for (const entry of entries) {
    if (!G_RULE.test(entry.rule) || entry.resolution.enhancement === undefined) continue;
    const [file, lineText] = splitLineAnchor(entry.where);
    const markerRemains = lineText !== null && markers.some((marker) =>
      marker.rule === entry.rule && marker.file === file && marker.line === Number(lineText),
    );
    if (markerRemains && statuses.get(entry.resolution.enhancement)?.state === "CLOSED") {
      warnings.push(`${entry.rule} ${entry.where}: ${entry.resolution.enhancement} is closed while the guardrail marker remains`);
    }
  }
  return warnings;
}

/** Check that a duration row still identifies a test in the current tree. */
export function staleTestWarnings(root, entries) {
  const warnings = [];
  for (const entry of entries.filter((candidate) => candidate.rule === "test-duration")) {
    const location = parseDurationLocation(entry.where);
    const sourcePath = resolve(root, location.file);
    let source;
    try {
      source = readFileSync(sourcePath, "utf8");
    } catch {
      warnings.push(`${entry.rule} ${entry.where}: test file no longer exists; remove the ledger row`);
      continue;
    }
    if (location.line === null && location.name !== null) {
      const name = location.name;
      const declaration = new RegExp(`\\b(?:test|it)\\s*\\(\\s*[\"'\\x60]${escapeRegExp(name)}[\"'\\x60]`, "u");
      if (!declaration.test(source)) {
        const dynamicName = /\b(?:test|it)\s*\(\s*(?:[A-Za-z_$][\w$]*|`[^`]*\$\{)/u.test(source);
        warnings.push(dynamicName
          ? `${entry.rule} ${entry.where}: test name may be dynamically generated; source text cannot confirm it, use a file:line#test-name anchor if this row persists`
          : `${entry.rule} ${entry.where}: test no longer exists; remove the ledger row`);
      }
    } else if (location.line !== null) {
      const line = source.split(/\r?\n/u)[location.line - 1] ?? "";
      if (!/\b(?:test|it)\s*\(/u.test(line)) warnings.push(`${entry.rule} ${entry.where}: test line no longer exists; remove the ledger row`);
    } else {
      warnings.push(`${entry.rule} ${entry.where}: expected file#test-name or file:line location`);
    }
  }
  return warnings;
}

function splitLineAnchor(where) {
  const match = /^(.*):(\d+)$/u.exec(where);
  return match === null ? [where, null] : [match[1], match[2]];
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function walk(directory, visit) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) walk(resolve(directory, entry.name), visit);
    } else if (entry.isFile()) {
      const file = resolve(directory, entry.name);
      if (TEST_EXTENSIONS.has(extname(file))) visit(file);
    }
  }
}

async function main() {
  const root = resolve(process.argv[2] ?? repoRoot);
  const ledgerPath = resolve(root, "tools/guardrails/exceptions.json");
  const { entries, warnings: validationWarnings } = readExceptionLedger(ledgerPath);
  const markerResult = scanGuardrailMarkers(root, entries);
  const warnings = [
    ...validationWarnings,
    ...markerResult.warnings,
    ...staleTestWarnings(root, entries),
  ];
  const issues = await inspectEnhancementIssues(entries, {
    token: process.env.GITHUB_TOKEN,
    repository: process.env.GITHUB_REPOSITORY,
  });
  warnings.push(...issues.warnings);
  warnings.push(...closedGuardrailMarkerWarnings(entries, markerResult.markers, issues.statuses));

  const counts = new Map();
  for (const entry of entries) counts.set(entry.rule, (counts.get(entry.rule) ?? 0) + 1);
  const summaryRows = [...counts]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([rule, count]) => `| ${rule} | ${count} |`);
  const summary = [
    "### Exception ledger",
    "",
    "| Rule | Entries |",
    "| --- | ---: |",
    ...summaryRows,
    `| **Total** | **${entries.length}** |`,
    "",
  ].join("\n");
  console.log(`exception ledger: ${entries.length} valid row(s); ${[...counts].map(([rule, count]) => `${rule}=${count}`).join(", ") || "no rows"}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  for (const warning of warnings) console.warn(`::warning::${warning.replace(/%/gu, "%25").replace(/\r/gu, "%0D").replace(/\n/gu, "%0A")}`);
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.warn(`::warning::exception ledger check could not complete: ${error.message}`);
    process.exitCode = 0;
  });
}
