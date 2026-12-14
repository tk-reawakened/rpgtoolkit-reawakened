import { spawnSync } from "node:child_process";
import { after, test } from "node:test";
import { deepEqual, equal, match } from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  closedEnhancementWarnings,
  closedGuardrailMarkerWarnings,
  inspectEnhancementIssues,
  readExceptionLedger,
  scanGuardrailMarkers,
  staleTestWarnings,
  validateExceptionLedger,
} from "../check-exceptions.mjs";

const scratch = [];
after(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});
const checkerSource = fileURLToPath(new URL("../check-exceptions.mjs", import.meta.url));
const durationsSource = fileURLToPath(new URL("../../no-skips/durations.mjs", import.meta.url));

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), "exception-ledger-"));
  scratch.push(root);
  return root;
}
test("the advisory checker runs in a fresh dependency-free defer workspace", () => {
  const root = makeRoot();
  const tools = join(root, "tools");
  const guardrails = join(tools, "guardrails");
  const noSkips = join(tools, "no-skips");
  mkdirSync(guardrails, { recursive: true });
  mkdirSync(noSkips, { recursive: true });
  copyFileSync(checkerSource, join(guardrails, "check-exceptions.mjs"));
  copyFileSync(durationsSource, join(noSkips, "durations.mjs"));
  writeFileSync(join(guardrails, "exceptions.json"), JSON.stringify({
    version: 1,
    entries: [{
      rule: "G6",
      where: "packages/host/src/desktop.ts:1",
      reason: "The desktop host loads this file from the packaged runtime.",
      budget: null,
      resolution: { permanent: "No host-neutral alternative exists for this entry point.", adr: "ADR-0013" },
    }],
  }));
  equal(existsSync(join(root, "node_modules")), false);
  const result = spawnSync(process.execPath, ["tools/guardrails/check-exceptions.mjs", root], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_TOKEN: "", GITHUB_REPOSITORY: "" },
  });
  equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  match(`${result.stdout}\n${result.stderr}`, /TypeScript parser unavailable; guardrail marker scanning was skipped/u);
});

const enhancementEntry = {
  rule: "test-duration",
  where: "packages/core/test/slow.test.ts#stock battle integration",
  reason: "The case boots the real stock battle so it continues to prove menu, action and rendering behavior.",
  budget: 2500,
  resolution: { enhancement: "#123" },
};

test("a seeded valid row is counted without a false stale-row warning", () => {
  const root = makeRoot();
  mkdirSync(join(root, "tools", "guardrails"), { recursive: true });
  mkdirSync(join(root, "packages", "core", "test"), { recursive: true });
  writeFileSync(join(root, "packages", "core", "test", "slow.test.ts"), 'test("still-running proof", () => {});\n');

  writeFileSync(join(root, "tools", "guardrails", "exceptions.json"), JSON.stringify({
    version: 1,
    entries: [{
      ...enhancementEntry,
      where: "packages/core/test/slow.test.ts#still-running proof",
    }],
  }));
  const result = spawnSync(process.execPath, [checkerSource, root], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_TOKEN: "", GITHUB_REPOSITORY: "" },
  });
  equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  match(result.stdout, /exception ledger: 1 valid row\(s\); test-duration=1/u);
  equal(`${result.stdout}\n${result.stderr}`.includes("test no longer exists; remove the ledger row"), false);
});

test("the contract accepts only one complete resolution and reports exact field paths", () => {
  const valid = validateExceptionLedger({ version: 1, entries: [enhancementEntry] });
  deepEqual(valid.warnings, []);
  deepEqual(valid.entries, [enhancementEntry]);

  const invalid = validateExceptionLedger({
    version: 1,
    entries: [
      { ...enhancementEntry, reason: " ", budget: 1000, resolution: { enhancement: "#123", permanent: "also" } },
      { ...enhancementEntry, where: "../outside.test.ts#case" },
      { ...enhancementEntry, where: "C:/outside.test.ts#case" },
    ],
  });
  match(invalid.warnings.join("\n"), /\$\.entries\[0\]\.reason/u);
  match(invalid.warnings.join("\n"), /\$\.entries\[0\]\.budget/u);
  match(invalid.warnings.join("\n"), /\$\.entries\[0\]\.resolution/u);
  match(invalid.warnings.join("\n"), /\$\.entries\[1\]\.where/u);
  match(invalid.warnings.join("\n"), /\$\.entries\[2\]\.where/u);
  equal(invalid.entries.length, 0);
});

test("unsupported ledger versions reject the entire envelope even with otherwise valid rows", () => {
  const result = validateExceptionLedger({ version: 2, entries: [enhancementEntry] });
  deepEqual(result.entries, []);
  match(result.warnings.join("\n"), /\$\.version: expected 1/u);
});

test("duplicate rule locations reject the later row", () => {
  const result = validateExceptionLedger({
    version: 1,
    entries: [enhancementEntry, { ...enhancementEntry, reason: "duplicate" }],
  });
  equal(result.entries.length, 1);
  match(result.warnings.join("\n"), /\$\.entries\[1\]\.where: duplicates/u);
});

test("G markers are exact comment-line approvals and accept enhancement resolution with inline ADR", () => {
  const root = makeRoot();
  const source = "packages/host/src/desktop.ts";
  mkdirSync(join(root, "packages/host/src"), { recursive: true });
  mkdirSync(join(root, "docs/adr"), { recursive: true });
  writeFileSync(join(root, "docs/adr/0013-desktop-shell.md"), [
    "# ADR 0013",
    "* **Status:** Accepted",
    "* **Guard-rail exception:** `guardrail-exception: G6 ADR-0013` — one documented exception.",
    "",
  ].join("\n"));
  writeFileSync(join(root, source), [
    "const apostropheRegex = /'/;",
    "// guardrail-exception: G6 ADR-0013",
    'console.warn("guardrail-exception: G6 ADR-0013");',
    "",
  ].join("\n"));
  const entry = {
    rule: "G6",
    where: `${source}:2`,
    reason: "The desktop host loads this file from the packaged runtime.",
    budget: null,
    resolution: { permanent: "No host-neutral alternative exists for this entry point.", adr: "ADR-0013" },
  };
  deepEqual(scanGuardrailMarkers(root, [entry]).warnings, []);
  const enhancement = scanGuardrailMarkers(root, [{ ...entry, resolution: { enhancement: "#123" } }]);
  deepEqual(enhancement.warnings, []);
  equal(enhancement.markers.length, 1);
  const fileOnly = scanGuardrailMarkers(root, [{ ...entry, where: source }]);
  match(fileOnly.warnings.join("\n"), /exact inline guardrail marker/u);
});

test("an ADR filename alone does not approve a guardrail exception", () => {
  const root = makeRoot();
  const source = "tools/host.ts";
  mkdirSync(join(root, "tools"), { recursive: true });
  mkdirSync(join(root, "docs/adr"), { recursive: true });
  writeFileSync(join(root, "docs/adr/0013-desktop-shell.md"), [
    "# ADR 0013",
    "* **Status:** Proposed",
    "* **Guard-rail exception:** `guardrail-exception: G6 ADR-0013`",
    "",
  ].join("\n"));
  writeFileSync(join(root, source), "// guardrail-exception: G6 ADR-0013\n");
  const entry = {
    rule: "G6",
    where: `${source}:1`,
    reason: "The desktop host loads this file from the packaged runtime.",
    budget: null,
    resolution: { enhancement: "#123" },
  };
  match(scanGuardrailMarkers(root, [entry]).warnings.join("\n"), /does not record an accepted guardrail exception/u);
  writeFileSync(join(root, "docs/adr/0013-desktop-shell.md"), [
    "# ADR 0013",
    "* **Status:** Accepted",
    "* Design notes mention G6, but no marker authorizes it.",
    "",
  ].join("\n"));
  match(scanGuardrailMarkers(root, [entry]).warnings.join("\n"), /does not record an accepted guardrail exception/u);
});

test("G marker approvals require the referenced ADR file", () => {
  const root = makeRoot();
  const source = "tools/host.ts";
  mkdirSync(join(root, "tools"), { recursive: true });
  writeFileSync(join(root, source), "// guardrail-exception: G6 ADR-0013\n");
  const entry = {
    rule: "G6",
    where: `${source}:1`,
    reason: "The desktop host loads this file from the packaged runtime.",
    budget: null,
    resolution: { enhancement: "#123" },
  };
  match(scanGuardrailMarkers(root, [entry]).warnings.join("\n"), /ADR-0013 ADR does not exist/u);
});

test("a closed G row only reports its exact remaining marker", () => {
  const entry = {
    rule: "G6",
    where: "packages/host/src/desktop.ts:1",
    resolution: { enhancement: "#123" },
  };
  const status = new Map([["#123", { state: "CLOSED" }]]);
  const otherLine = [{ rule: "G6", adr: "ADR-0013", file: "packages/host/src/desktop.ts", line: 2 }];
  deepEqual(closedGuardrailMarkerWarnings([entry], otherLine, status), []);
  deepEqual(closedGuardrailMarkerWarnings([entry], [{ ...otherLine[0], line: 1 }], status), [
    "G6 packages/host/src/desktop.ts:1: #123 is closed while the guardrail marker remains",
  ]);
});

test("ledger read failures return warnings and no accepted entries", () => {
  const missing = readExceptionLedger("/no/such/exception-ledger.json");
  equal(missing.entries.length, 0);
  match(missing.warnings.join("\n"), /cannot read exception ledger/u);

  const root = makeRoot();
  const invalidJson = join(root, "exceptions.json");
  writeFileSync(invalidJson, "{");
  const invalid = readExceptionLedger(invalidJson);
  equal(invalid.entries.length, 0);
  match(invalid.warnings.join("\n"), /invalid JSON/u);
});

test("duration rows validate name and source-line identities without deleting dynamic-name tests", () => {
  const root = makeRoot();
  const testFile = "packages/core/test/slow.test.ts";
  mkdirSync(join(root, "packages/core/test"), { recursive: true });
  writeFileSync(join(root, testFile), [
    'import { test } from "node:test";',
    'test("stock battle integration", () => {});',
    "test(`dynamic ${value}`, () => {});",
    "",
  ].join("\n"));
  deepEqual(staleTestWarnings(root, [enhancementEntry]), []);
  const missingFile = staleTestWarnings(root, [{ ...enhancementEntry, where: "packages/core/test/gone.test.ts#missing" }]).join("\n");
  match(missingFile, /test file no longer exists/u);
  const missingName = staleTestWarnings(root, [{ ...enhancementEntry, where: "packages/core/test/slow.test.ts#renamed test" }]).join("\n");
  match(missingName, /dynamically generated/u);
  equal(/test no longer exists/u.test(missingName), false);
  deepEqual(staleTestWarnings(root, [{ ...enhancementEntry, where: "packages/core/test/slow.test.ts:3" }]), []);
  deepEqual(staleTestWarnings(root, [{ ...enhancementEntry, where: "packages/core/test/slow.test.ts:3#dynamic 1" }]), []);
});

test("enhancement status reads are warning-only and closed tickets are reported only while a break persists", async () => {
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    match(body.query, /issue\(number: 123\)/u);
    return {
      ok: true,
      async json() {
        return { data: { repository: { i0: { state: "CLOSED", labels: { nodes: [{ name: "enhancement" }] } } } } };
      },
    };
  };
  const result = await inspectEnhancementIssues([enhancementEntry], {
    token: "test-token",
    repository: "owner/repository",
    fetchImpl,
  });
  deepEqual(result.warnings, []);
  deepEqual(closedEnhancementWarnings([enhancementEntry], [
    { file: "packages/core/test/slow.test.ts", name: "stock battle integration", line: 2, ms: 1200 },
  ], result.statuses), [
    "test-duration packages/core/test/slow.test.ts#stock battle integration: #123 is closed while the measured break persists; reopen it or create a replacement",
  ]);
  deepEqual(closedEnhancementWarnings([enhancementEntry], [
    { file: "packages/core/test/slow.test.ts", name: "stock battle integration", line: 2, ms: 1000 },
  ], result.statuses), []);
  const unavailable = await inspectEnhancementIssues([enhancementEntry], { repository: "owner/repository" });
  match(unavailable.warnings.join("\\n"), /status is unknown/u);
  let signal;
  const timedOut = await inspectEnhancementIssues([enhancementEntry], {
    token: "test-token",
    repository: "owner/repository",
    timeoutMs: 5,
    fetchImpl: async (_url, options) => ({
      ok: true,
      async json() {
        signal = options.signal;
        return new Promise(() => {});
      },
    }),
  });
  match(timedOut.warnings.join("\\n"), /API request timed out after 5 ms/u);
  equal(timedOut.statuses.size, 0);
  equal(signal.aborted, true);

  const unreachable = await inspectEnhancementIssues([enhancementEntry], {
    token: "test-token",
    repository: "owner/repository",
    fetchImpl: async () => { throw new Error("offline"); },
  });
  match(unreachable.warnings.join("\\n"), /API request failed: offline/u);
  equal(unreachable.statuses.size, 0);

  const missingLabel = await inspectEnhancementIssues([enhancementEntry], {
    token: "test-token",
    repository: "owner/repository",
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { data: { repository: { i0: { state: "OPEN", labels: { nodes: [] } } } } };
      },
    }),
  });
  match(missingLabel.warnings.join("\\n"), /#123: enhancement resolution must target an issue labelled enhancement/u);
  deepEqual(missingLabel.statuses.get("#123"), { state: "OPEN", labels: [] });
});
