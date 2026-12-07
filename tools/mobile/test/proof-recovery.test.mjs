import { deepEqual, equal, match, rejects } from "node:assert/strict";
import { test } from "node:test";
import { runWithClosedTargetRecovery } from "../proof-recovery.mjs";

const closedSnapshot = { pageIsClosed: true, pageUrl: "https://localhost/", events: [{ type: "page-close" }, { type: "context-close" }] };
const crashedSnapshot = { pageIsClosed: true, pageUrl: "https://localhost/", events: [{ type: "page-crash" }, { type: "page-close" }] };
const openSnapshot = { pageIsClosed: false, pageUrl: "https://localhost/", events: [] };
const running = (pid) => ({ status: 0, stdout: String(pid), stderr: "" });
const offline = { status: 1, stdout: "", stderr: "adb: device offline" };
const absent = { status: 1, stdout: "", stderr: "" };

// A scripted harness: `attempts[n]` is what attempt n+1 does, `pidof` is consumed in order, and every side effect is logged.
function harness({ attempts, snapshot = closedSnapshot, pidof, device = { status: 0, stdout: "", stderr: "" }, expectedPid = "2474", reconnect, now }) {
  const calls = [];
  const pidofResults = [...pidof];
  let attemptIndex = 0;
  let clock = 0;
  const run = () => runWithClosedTargetRecovery({
    attempt: async () => {
      calls.push("attempt");
      const step = attempts[attemptIndex++];
      return step();
    },
    snapshot: () => { calls.push("snapshot"); return snapshot; },
    sampleProcess: () => { calls.push("pidof"); return pidofResults.length > 1 ? pidofResults.shift() : pidofResults[0]; },
    waitForDevice: (timeoutMs) => { calls.push(`wait-for-device ${timeoutMs}`); return device; },
    reconnect: reconnect ?? (async () => { calls.push("reconnect"); return { pid: "2474" }; }),
    expectedPid,
    sampledAt: "test catch",
    now: now ?? (() => clock),
    delay: async (ms) => { clock += ms; calls.push(`delay ${ms}`); },
    deviceTimeoutMs: 30_000,
    processTimeoutMs: 15_000,
  });
  return { run, calls };
}

const fail = (message) => () => { throw new Error(message); };

test("a first-attempt success never samples or recovers", async () => {
  const { run, calls } = harness({ attempts: [() => "ok"], pidof: [running(2474)] });
  const result = await run();
  equal(result.value, "ok");
  deepEqual(result.attempts, []);
  deepEqual(calls, ["attempt"]);
});

test("a closed target with adb offline and the same app pid reattaches once and retries", async () => {
  const { run, calls } = harness({
    attempts: [fail("page.reload: Target page, context or browser has been closed"), () => "recovered"],
    pidof: [offline, running(2474)],
  });
  const result = await run();
  equal(result.value, "recovered");
  // The target and process are sampled before any teardown, then adb is awaited, then the single reattach, then the retry.
  deepEqual(calls, ["attempt", "pidof", "snapshot", "wait-for-device 30000", "pidof", "reconnect", "attempt"]);
  equal(result.attempts.length, 1);
  equal(result.attempts[0].closure.targetClosed, true);
  equal(result.attempts[0].closure.appProcessState, "unknown");
  equal(result.attempts[0].closure.pidofRaw.stderr, "adb: device offline");
  equal(result.attempts[0].recovery.outcome, "reattached");
  equal(result.attempts[0].recovery.pid, "2474");
});

test("an adb transport that is still unknown is polled within the bound before deciding", async () => {
  const { run, calls } = harness({
    attempts: [fail("closed"), () => "recovered"],
    pidof: [offline, offline, offline, running(2474)],
  });
  equal((await run()).value, "recovered");
  equal(calls.filter((call) => call.startsWith("delay")).length, 2);
});

test("a transport that never recovers is refused when the poll bound is spent", async () => {
  const { run, calls } = harness({ attempts: [fail("closed")], pidof: [offline] });
  await rejects(run, /closed/);
  equal(calls.includes("reconnect"), false);
  equal(calls.filter((call) => call === "attempt").length, 1);
});

test("a crashed page that then closed is not recovered", async () => {
  const { run, calls } = harness({ attempts: [fail("renderer crashed")], snapshot: crashedSnapshot, pidof: [running(2474)] });
  await rejects(run, /renderer crashed/);
  equal(calls.some((call) => call.startsWith("wait-for-device") || call === "reconnect"), false);
});

test("a failure with the target still open is not recovered or retried", async () => {
  const { run, calls } = harness({ attempts: [fail("assertion failed")], snapshot: openSnapshot, pidof: [running(2474)] });
  await rejects(run, /assertion failed/);
  equal(calls.filter((call) => call === "attempt").length, 1);
  equal(calls.includes("reconnect"), false);
});

test("a different or absent app process is refused", async () => {
  for (const after of [running(9999), absent]) {
    const { run, calls } = harness({ attempts: [fail("closed")], pidof: [offline, after] });
    await rejects(run, /closed/);
    equal(calls.includes("reconnect"), false);
  }
});

test("adb that does not come back is refused with the original error", async () => {
  const { run, calls } = harness({
    attempts: [fail("closed")],
    pidof: [offline],
    device: { status: null, stdout: "", stderr: "ETIMEDOUT" },
  });
  await rejects(run, /closed/);
  equal(calls.includes("reconnect"), false);
});

test("no recorded attach pid means no recovery", async () => {
  const { run, calls } = harness({ attempts: [fail("closed")], pidof: [running(2474)], expectedPid: null });
  await rejects(run, /closed/);
  equal(calls.some((call) => call.startsWith("wait-for-device")), false);
});

test("a second failure after one recovery rethrows the second error and does not loop", async () => {
  const { run, calls } = harness({
    attempts: [fail("first closed"), fail("second closed")],
    pidof: [offline, running(2474), running(2474)],
  });
  const failure = await run().catch((error) => error);
  equal(failure.message, "second closed");
  equal(calls.filter((call) => call === "reconnect").length, 1);
  equal(calls.filter((call) => call === "attempt").length, 2);
});

test("the caller's attempts array records both failures even though the run throws", async () => {
  const attempts = [];
  const calls = [];
  const pidofs = [offline, running(2474), running(2474)];
  await rejects(() => runWithClosedTargetRecovery({
    attempts,
    attempt: async () => { throw new Error("closed again"); },
    snapshot: () => closedSnapshot,
    sampleProcess: () => pidofs.length > 1 ? pidofs.shift() : pidofs[0],
    waitForDevice: () => ({ status: 0, stdout: "", stderr: "" }),
    reconnect: async () => { calls.push("reconnect"); return { pid: "2474" }; },
    expectedPid: "2474",
    sampledAt: "test catch",
    delay: async () => {},
  }), /closed again/);
  deepEqual(attempts.map(({ attempt, recovery }) => [attempt, recovery.outcome]), [[1, "reattached"], [2, "refused"]]);
  equal(attempts[1].recovery.reason, "the retried attempt failed; recovery runs once");
});

test("a failed reattach reports itself and keeps the original failure as its cause", async () => {
  const { run } = harness({
    attempts: [fail("original closed")],
    pidof: [offline, running(2474)],
    reconnect: async () => { throw new Error("no WebView page"); },
  });
  const failure = await run().catch((error) => error);
  equal(/no WebView page/.test(failure.message) && /original closed/.test(failure.message), true);
  equal(failure.cause.message, "original closed");
});

test("a reattach that landed on a different process is not retried and keeps the original failure", async () => {
  for (const reattached of [{ pid: "9999" }, { pid: null }, undefined]) {
    const attempts = [];
    let attemptCalls = 0;
    const pidofResults = [offline, running(2474)];
    const failure = await runWithClosedTargetRecovery({
      attempts,
      attempt: async () => { attemptCalls += 1; throw new Error("original closed"); },
      snapshot: () => closedSnapshot,
      // Before the reconnect the app still looks like the attached process; only the reattach reveals the new one.
      sampleProcess: () => pidofResults.length > 1 ? pidofResults.shift() : pidofResults[0],
      waitForDevice: () => ({ status: 0, stdout: "", stderr: "" }),
      reconnect: async () => reattached,
      expectedPid: "2474",
      sampledAt: "test catch",
      delay: async () => {},
    }).catch((error) => error);
    match(failure.message, /not retrying/);
    match(failure.cause.message, /original closed/);
    equal(attemptCalls, 1);
    equal(attempts.length, 1);
    equal(attempts[0].closure.targetClosed, true);
    equal(attempts[0].closure.pidofRaw.stderr, "adb: device offline");
    equal(attempts[0].recovery.outcome, "reattached-different-process");
  }
});
