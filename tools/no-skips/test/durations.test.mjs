// Tests for tools/no-skips/durations.mjs (the 1-second test rule, epic 28 #1892). Every test here is fast:
// the TAP literal is real `node --test --test-reporter=tap` output, and the rules are pure functions.
import { test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import {
  SLOW_TEST_MS,
  describe as describeFinding,
  evaluateDurations,
  formatDurationReport,
  durationAvailabilityWarning,
  durationLocationWarnings,
  parseProgressDurations,
} from "../durations.mjs";

test("parseProgressDurations reads stable file, line, test and duration fields and ignores suites", () => {
  const events = [
    'test-progress start {"file":"/repo/packages/a/test/one.test.ts","line":4,"name":"first","type":null,"duration_ms":null}',
    'test-progress finish {"file":"/repo/packages/a/test/one.test.ts","line":4,"name":"first","type":"test","duration_ms":1202.5}',
    'test-progress finish {"file":"/repo/packages/a/test/one.test.ts","line":1,"name":"suite","type":"suite","duration_ms":1300}',
    'test-progress finish {"file":"/repo/packages/a/test/bad.test.ts","line":2,"name":"bad","type":"test","duration_ms":"fast"}',
    "not a progress event",
  ].join("\r\n");
  deepEqual(parseProgressDurations(events, "/repo"), [
    { file: "packages/a/test/one.test.ts", line: 4, name: "first", ms: 1202.5 },
  ]);
});

test("parseProgressDurations keeps identical names distinct by source line", () => {
  const events = [
    'test-progress finish {"file":"/repo/a.test.ts","line":3,"name":"duplicate","type":"test","duration_ms":1201}',
    'test-progress finish {"file":"/repo/a.test.ts","line":8,"name":"duplicate","type":"test","duration_ms":1400}',
  ].join("\n");
  const tests = parseProgressDurations(events, "/repo");
  const ledger = [{ rule: "test-duration", where: "a.test.ts:3", budget: 1500 }];
  deepEqual(evaluateDurations(tests, ledger), [
    { kind: "unlogged", file: "a.test.ts", line: 8, name: "duplicate", ms: 1400 },
  ]);
});

test("a test over the limit with no ledger entry is unlogged", () => {
  const tests = [{ file: "f.test.ts", name: "slow", ms: 1200 }];
  deepEqual(evaluateDurations(tests, []), [{ kind: "unlogged", file: "f.test.ts", name: "slow", ms: 1200 }]);
});

test("the limit is strict: exactly 1000 ms is not over the rule", () => {
  equal(SLOW_TEST_MS, 1000);
  deepEqual(evaluateDurations([{ file: "f", name: "edge", ms: 1000 }], []), []);
  deepEqual(evaluateDurations([{ file: "f", name: "edge", ms: 1000.5 }], []).map(({ kind }) => kind), ["unlogged"]);
});

test("a unique test can use an exact source-line ledger anchor", () => {
  const tests = [{ file: "f.test.ts", line: 4, name: "unique", ms: 1200 }];
  const ledger = [{ rule: "test-duration", where: "f.test.ts:4", budget: 1500 }];
  deepEqual(evaluateDurations(tests, ledger), []);
});
test("a source-line anchor cannot exempt multiple generated tests sharing that line", () => {
  const tests = Array.from({ length: 16 }, (_, index) => ({
    file: "engine-boot.test.ts",
    line: 565,
    name: `generated case ${index}`,
    ms: index === 7 ? 1200 : 40,
  }));
  const broad = [{ rule: "test-duration", where: "engine-boot.test.ts:565", budget: 1500 }];
  deepEqual(evaluateDurations(tests, broad), [
    { kind: "unlogged", file: "engine-boot.test.ts", line: 565, name: "generated case 7", ms: 1200 },
  ]);
  match(durationLocationWarnings(tests, broad).join("\n"), /source line identifies multiple tests; use engine-boot\.test\.ts:565#<test name>/u);

  const precise = [{ ...broad[0], where: "engine-boot.test.ts:565#generated case 7" }];
  deepEqual(evaluateDurations(tests, precise), []);
  deepEqual(durationLocationWarnings(tests, precise), []);
});

test("duration reporting warns when TAP ran tests but no finish events were parsed", () => {
  const progress = 'test-progress start {"file":"/repo/a.test.ts","line":4,"name":"running","type":null,"duration_ms":null}';
  const completed = parseProgressDurations(progress, "/repo");
  equal(completed.length, 0);
  match(durationAvailabilityWarning(2, completed.length), /duration events are unavailable/u);
  equal(durationAvailabilityWarning(0, 0), null);
  equal(durationAvailabilityWarning(2, 1), null);
});

test("a logged test within its budget is accepted", () => {
  const tests = [{ file: "f.test.ts", name: "slow", ms: 1200 }];
  const ledger = [{ rule: "test-duration", where: "f.test.ts#slow", budget: 1500 }];
  deepEqual(evaluateDurations(tests, ledger), []);
});

test("a logged test over its budget fails with over-budget", () => {
  const tests = [{ file: "f.test.ts", name: "slow", ms: 1600 }];
  const ledger = [{ rule: "test-duration", where: "f.test.ts#slow", budget: 1500 }];
  deepEqual(evaluateDurations(tests, ledger), [
    { kind: "over-budget", file: "f.test.ts", name: "slow", ms: 1600, budget: 1500 },
  ]);
});

test("a ledger entry whose test is now under the limit asks for its removal", () => {
  const tests = [{ file: "f.test.ts", name: "slow", ms: 40 }];
  const ledger = [{ rule: "test-duration", where: "f.test.ts#slow", budget: 1500 }];
  deepEqual(evaluateDurations(tests, ledger), [
    { kind: "remove", file: "f.test.ts", name: "slow", ms: 40, budget: 1500 },
  ]);
});

test("an entry whose test no longer exists is not a finding, and other rules' entries are ignored", () => {
  const ledger = [
    { rule: "test-duration", where: "gone.test.ts#missing", budget: 1500 },
    { rule: "G3", where: "f.test.ts#slow", budget: 1 },
  ];
  // `slow` has no test-duration entry (the G3 entry is another rule's), so it is unlogged; the stale entry is silent.
  deepEqual(evaluateDurations([{ file: "f.test.ts", name: "slow", ms: 1200 }], ledger), [
    { kind: "unlogged", file: "f.test.ts", name: "slow", ms: 1200 },
  ]);
});

test("the report lists the slowest tests and keeps unlogged tests out of the annotations", () => {
  const tests = [
    { file: "a.test.ts", name: "fast", ms: 3 },
    { file: "a.test.ts", name: "slow", ms: 1200 },
    { file: "b.test.ts", name: "logged", ms: 1600 },
  ];
  const ledger = [{ rule: "test-duration", where: "b.test.ts#logged", budget: 1500 }];
  const findings = evaluateDurations(tests, ledger);
  const { markdown, annotations } = formatDurationReport(tests, findings);
  match(markdown, /\| 1600 \| logged \| b\.test\.ts \|/u);
  match(markdown, /### Rule findings/u);
  deepEqual(annotations, ["::warning file=b.test.ts::logged (b.test.ts) took 1600 ms, over its ledger budget of 1500 ms."]);
});

test("the report shows at most the 20 slowest tests", () => {
  const tests = Array.from({ length: 25 }, (_, index) => ({ file: "f", name: `t${index}`, ms: index }));
  const { markdown } = formatDurationReport(tests, []);
  equal(markdown.match(/^\| \d+ \|/gmu).length, 20);
  match(markdown, /^\| 24 \| t24 \| f \|/mu);
});

test("test names are escaped so they cannot break the Markdown table or the annotation", () => {
  const tests = [{ file: "a:b,c.test.ts", name: "x | y\nz", ms: 2000 }];
  const { markdown, annotations } = formatDurationReport(tests, []);
  match(markdown, /\| 2000 \| x \\\| y z \| a:b,c\.test\.ts \|/u);
  equal(annotations.length, 0);
  const findings = evaluateDurations([{ file: "a:b,c.test.ts", name: "p%q", ms: 1600 }], [
    { rule: "test-duration", where: "a:b,c.test.ts#p%q", budget: 1500 },
  ]);
  const { annotations: lines } = formatDurationReport([], findings);
  match(lines[0], /^::warning file=a%3Ab%2Cc\.test\.ts::/u);
  ok(!lines[0].includes("p%q"), "the percent sign in the name is escaped in the message");
});

test("describe names the action for each finding kind", () => {
  match(describeFinding({ kind: "unlogged", file: "f", name: "n", ms: 1200 }), /log an exception/u);
  match(describeFinding({ kind: "over-budget", file: "f", name: "n", ms: 1600, budget: 1500 }), /over its ledger budget/u);
  match(describeFinding({ kind: "remove", file: "f", name: "n", ms: 40 }), /remove its ledger entry/u);
});
