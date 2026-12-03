import assert from "node:assert/strict";
import { test } from "node:test";

import { desktopStartupFailure, hasAdvancingLiveStatus } from "../startup-diagnostics.mjs";

const target = {
  id: "page-1",
  type: "page",
  url: "app://player/packages/runner-desktop/app/player.html?__tkrStartupTrace=1",
  title: "TK Reawakened player",
  webSocketDebuggerUrl: "ws://must-not-leak",
};

const page = {
  href: target.url,
  readyState: "complete",
  title: target.title,
  status: { text: "opening game…", hidden: false },
  bridge: { launchInfo: "function", openPackage: "function", debug: "function" },
  live: null,
  startupTrace: {
    current: "package-open.pending",
    events: [
      { stage: "renderer.started", elapsedMs: 0 },
      { stage: "launch-info.resolved", elapsedMs: 12 },
      { stage: "package-open.pending", elapsedMs: 13 },
    ],
  },
};

test("startup timeout preserves target and exact pending startup stage without claiming audio", async () => {
  let request;
  const failure = await desktopStartupFailure({
    reason: "the live page published no status",
    target,
    evaluatePage: async (expression, options) => {
      request = { expression, options };
      return page;
    },
  });

  assert.equal(failure.name, "DesktopStartupError");
  assert.match(failure.message, /the live page published no status/);
  assert.match(failure.message, /package-open\.pending/);
  assert.match(failure.message, /launch-info\.resolved/);
  assert.match(failure.message, /app:\/\/player/);
  assert.match(failure.message, /"type":"page"/);
  assert.doesNotMatch(failure.message, /ws:\/\/must-not-leak|audio success/i);
  assert.equal(request.options.timeoutMs, 1_500);
  assert.match(request.expression, /document\.readyState/);
  assert.match(request.expression, /window\.__tkrStartupTrace/);
});

test("snapshot capture errors preserve the readiness failure and report the capture problem", async () => {
  const failure = await desktopStartupFailure({
    reason: "the live page published no status",
    target,
    evaluatePage: async () => { throw new Error("renderer stopped responding"); },
  });

  assert.match(failure.message, /the live page published no status/);
  assert.match(failure.message, /renderer stopped responding/);
  assert.match(failure.message, /"page":null/);
  assert.doesNotMatch(failure.message, /audio success/i);
});
test("readiness requires a positive live tick", () => {
  assert.equal(hasAdvancingLiveStatus(null), false);
  assert.equal(hasAdvancingLiveStatus({ tick: 0 }), false);
  assert.equal(hasAdvancingLiveStatus({}), false);
  assert.equal(hasAdvancingLiveStatus({ tick: 1 }), true);
});
