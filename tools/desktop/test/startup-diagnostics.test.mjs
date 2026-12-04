import assert from "node:assert/strict";
import { test } from "node:test";

import {
  desktopStartupFailure,
  hasAdvancingLiveStatus,
  hasCompleteStartupTrace,
  hasReadyDesktopStatus,
  observedDesktopTarget,
  REQUIRED_STARTUP_STAGES,
  safeDesktopUrl,
  selectExpectedDesktopTarget,
  selectDesktopBootstrapTarget,
  isOwnedDesktopBootstrapDocument,
  STARTUP_SNAPSHOT_EXPRESSION,
  waitForExpectedPageUrl,
} from "../startup-diagnostics.mjs";
const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const target = {
  id: "page-1",
  type: "page",
  url: `app://player/packages/runner-desktop/app/player.html?__tkrStartupTrace=1&__tkrExpectedPackageSha256=${HASH}`,
  title: "TK Reawakened player",
  webSocketDebuggerUrl: "ws://must-not-leak",
};

function startupTrace(hash = HASH) {
  return {
    current: "live-status.published",
    expectedPackageSha256: hash,
    packageSha256: hash,
    events: REQUIRED_STARTUP_STAGES.map((stage, elapsedMs) => ({ stage, elapsedMs })),
  };
}

test("target selection requires the exact app page and preserves safe metadata", () => {
  const wrongType = { ...target, id: "worker", type: "worker" };
  const wrongUrl = { ...target, id: "other-page", url: "app://player/packages/other.html" };

  assert.deepEqual(selectExpectedDesktopTarget([wrongType, wrongUrl, target], target.url), target);
  assert.equal(selectExpectedDesktopTarget([wrongType, wrongUrl], target.url), null);
  assert.deepEqual(observedDesktopTarget([wrongUrl]), {
    id: "other-page",
    type: "page",
    url: "app://player/packages/other.html",
    title: "TK Reawakened player",
  });
  assert.deepEqual(observedDesktopTarget([{
    ...wrongUrl,
    url: "https://user:secret@example.test/safe/route?token=private",
  }]), {
    id: "other-page",
    type: "page",
    url: "https:<redacted>",
    title: "TK Reawakened player",
  });
});

test("bootstrap target and loaded document belong to one completed Electron webContents", () => {
  const blank = {
    id: "blank-1",
    type: "page",
    url: "about:blank",
    title: "",
    webSocketDebuggerUrl: "ws://private",
  };
  assert.deepEqual(selectDesktopBootstrapTarget([blank]), blank);
  assert.equal(selectDesktopBootstrapTarget([{ ...blank, url: "" }])?.url, "");
  assert.equal(selectDesktopBootstrapTarget([blank, { ...blank, id: "blank-2" }]), null);
  assert.equal(selectDesktopBootstrapTarget([{ ...blank, url: target.url }]), null);
  const document = {
    href: "about:blank",
    readyState: "complete",
    bootstrap: { processId: 1024, webContentsId: 7 },
  };
  assert.equal(isOwnedDesktopBootstrapDocument(document, 1024, 7), true);
  assert.equal(isOwnedDesktopBootstrapDocument({ ...document, readyState: "loading" }, 1024, 7), false);
  assert.equal(isOwnedDesktopBootstrapDocument({ ...document, href: target.url }, 1024, 7), false);
  assert.equal(isOwnedDesktopBootstrapDocument(document, 1025, 7), false);
  assert.equal(isOwnedDesktopBootstrapDocument(document, 1024, 8), false);
});
test("page URL wait accepts the expected navigation after a complete old document", async () => {
  const documents = [
    { href: "app://player/packages/previous.html", readyState: "complete" },
    { href: target.url, readyState: "loading" },
  ];
  const observed = await waitForExpectedPageUrl(async () => documents.shift(), target.url, async () => {}, 3);
  assert.deepEqual(observed, { href: target.url, readyState: "loading" });
});

test("page URL wait rejects a mismatch that persists through its bounded deadline", async () => {
  let attempts = 0;
  let pauses = 0;
  const observed = await waitForExpectedPageUrl(
    async () => {
      attempts += 1;
      return { href: "app://player/packages/previous.html", readyState: "complete" };
    },
    target.url,
    async () => { pauses += 1; },
    3,
  );
  assert.equal(observed, null);
  assert.equal(attempts, 3);
  assert.equal(pauses, 2);
});

test("readiness requires positive error-free status bound to the complete requested-package trace", () => {
  assert.equal(hasAdvancingLiveStatus(null), false);
  assert.equal(hasAdvancingLiveStatus({ tick: 0 }), false);
  assert.equal(hasAdvancingLiveStatus({ tick: 1, error: "failed" }), false);
  assert.equal(hasAdvancingLiveStatus({ tick: 1 }), true);

  assert.equal(hasCompleteStartupTrace(startupTrace(), HASH), true);
  assert.equal(hasCompleteStartupTrace(startupTrace(OTHER_HASH), HASH), false);
  assert.equal(hasCompleteStartupTrace({ ...startupTrace(), events: startupTrace().events.slice(0, -1) }, HASH), false);
  assert.equal(hasCompleteStartupTrace(startupTrace(), "short"), false);
  assert.equal(hasReadyDesktopStatus({ tick: 1 }, startupTrace(), HASH, true), true);
  assert.equal(hasReadyDesktopStatus({ tick: 1 }, startupTrace(OTHER_HASH), HASH, true), false);
  assert.equal(hasReadyDesktopStatus({ tick: 1 }, null, HASH, false), true);
});

test("desktop URL evidence preserves only app routes and redacts other payloads", async () => {
  assert.equal(safeDesktopUrl("app://player/path?token=secret#secret"), "app://player/path");
  assert.equal(safeDesktopUrl("app://user:secret@player/path?token=secret#secret"), "app:<redacted>");
  assert.equal(safeDesktopUrl("app://foreign/secret"), "app:<redacted>");
  assert.equal(safeDesktopUrl("app:opaque"), "app:<redacted>");
  assert.equal(safeDesktopUrl("data:text/plain,one two"), "data:<redacted>");
  assert.equal(safeDesktopUrl("not a URL with private-payload"), "<malformed-url>");

  const failure = await desktopStartupFailure({
    reason: "bootstrap failed at data:text/plain,first-secret SECOND_SECRET\nTHIRD_SECRET",
    originalError: new Error("CDP command rejected"),
    target: { ...target, url: "data:text/html,private-payload" },
    expectedUrl: "app://player/path?secret",
    evaluatePage: async () => { throw new Error("snapshot rejected"); },
  });
  assert.match(failure.message, /CDP command rejected/);
  assert.match(failure.message, /snapshot rejected/);
  assert.match(failure.message, /app:\/\/player\/path/);
  assert.doesNotMatch(failure.message, /private-payload|data:text|first-secret|SECOND_SECRET|THIRD_SECRET/);
  assert.equal((failure.message.match(/snapshot rejected/g) ?? []).length, 1);
});

test("startup timeout preserves target metadata and pending stages without audio claims", async () => {
  const failure = await desktopStartupFailure({
    reason: "the live page published no status",
    target,
    expectedUrl: target.url,
    evaluatePage: async () => ({
      href: target.url,
      readyState: "complete",
      title: target.title,
      status: { text: "opening game…", hidden: false },
      bridge: { launchInfo: "function", openPackage: "function", debug: "function" },
      live: null,
      startupTrace: {
        current: "package-open.pending",
        expectedPackageSha256: HASH,
        packageSha256: null,
        events: [
          { stage: "renderer.started", elapsedMs: 0 },
          { stage: "launch-info.resolved", elapsedMs: 12 },
          { stage: "package-open.pending", elapsedMs: 13 },
        ],
      },
    }),
  });

  assert.equal(failure.name, "DesktopStartupError");
  assert.match(failure.message, /the live page published no status/);
  assert.match(failure.message, /package-open\.pending/);
  assert.match(failure.message, /launch-info\.resolved/);
  assert.match(failure.message, /"type":"page"/);
  assert.match(failure.message, /"id":"page-1"/);
  assert.match(failure.message, /"expectedUrl":"app:\/\/player\/packages\/runner-desktop\/app\/player.html"/);
  assert.doesNotMatch(failure.message, /ws:\/\/must-not-leak|audio success/i);
  assert.match(STARTUP_SNAPSHOT_EXPRESSION, /slice\(-32\)/);
  assert.match(STARTUP_SNAPSHOT_EXPRESSION, /slice\(0, limit\)/);
});

test("readiness and snapshot errors retain bounded redacted evidence", async () => {
  const privatePath = "/Users/jensen/private/descriptor-path";
  const events = Array.from({ length: 40 }, (_, elapsedMs) => ({
    stage: `stage-${elapsedMs}`,
    elapsedMs,
    error: `${privatePath} ${"x".repeat(1_000)}`,
  }));
  const failure = await desktopStartupFailure({
    reason: `poll rejected at ${privatePath}`,
    originalError: new Error(`descriptor read failed: C:\\Users\\jensen\\private\\install.json ${privatePath}`),
    target,
    expectedUrl: target.url,
    evaluatePage: async () => ({
      href: target.url,
      title: "player",
      status: { text: `${privatePath} ${"s".repeat(1_000)}`, hidden: false },
      live: { tick: 0, error: `decode failed at ${privatePath}` },
      visibilityState: "visible",
      hasFocus: false,
      startupProgress: {
        frameCallbacks: 1_000,
        advanceResolutions: 999,
        advanceErrors: 1,
        submittedTicks: 0,
        lastSubmittedTicks: 0,
        lastTick: 0,
        lastFrameElapsedMs: 30_000,
        lastAdvanceElapsedMs: 29_900,
        lastAdvanceError: `${privatePath} ${"e".repeat(1_000)}`,
      },
      startupTrace: { current: "startup.error", expectedPackageSha256: HASH, packageSha256: HASH, events },
    }),
  });

  assert.match(failure.message, /poll rejected/);
  assert.match(failure.message, /descriptor read failed/);
  assert.match(failure.message, /decode failed/);
  assert.doesNotMatch(failure.message, /\/Users\/jensen\/private|C:\\Users\\jensen\\private|ws:\/\/must-not-leak/);
  assert.match(failure.message, /"hasFocus":false/);
  assert.match(failure.message, /"frameCallbacks":1000/);
  assert.ok(failure.message.includes("<path>"));
  assert.ok(failure.message.length < 15_000);
  assert.match(failure.message, /"events":\[\{"stage":"stage-8"/);
  assert.match(STARTUP_SNAPSHOT_EXPRESSION, /startupProgress/);
});

test("snapshot failure retains the original polling error and selected target", async () => {
  const failure = await desktopStartupFailure({
    reason: "the live page polling evaluation failed",
    originalError: new Error("renderer stopped responding"),
    target,
    expectedUrl: target.url,
    evaluatePage: async () => { throw new Error("snapshot request failed at /private/cache/package"); },
  });

  assert.match(failure.message, /the live page polling evaluation failed/);
  assert.match(failure.message, /renderer stopped responding/);
  assert.match(failure.message, /snapshot request failed/);
  assert.match(failure.message, /"id":"page-1"/);
  assert.match(failure.message, /"page":null/);
  assert.doesNotMatch(failure.message, /\/private\/cache|ws:\/\/must-not-leak/);
});
