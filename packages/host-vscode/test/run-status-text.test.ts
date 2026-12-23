import { equal } from "node:assert/strict";
import { test } from "node:test";
import { runStatusText } from "../src/run-status-text.ts";

test("the status bar tells a paused run from a running, waiting and finished one (#5333)", () => {
  const status = { tick: 5, board: null, stateHash: "", stalledOn: null, diagnostics: [], message: null };
  const text = (state: "starting" | "running" | "paused" | "stalled" | "ended" | "failed", stalledOn: string | null = null) => runStatusText({ ...status, state, stalledOn }, "Game");
  equal(text("starting"), "$(play) Starting run");
  equal(text("running"), "$(play) Game tick 5");
  equal(text("paused"), "$(debug-pause) Paused · Click the game");
  equal(text("stalled"), "$(loading~spin) Waiting for an asset");
  equal(text("stalled", "Media/a.mid"), "$(loading~spin) Waiting for Media/a.mid");
  equal(text("ended"), "$(check) Run ended");
  equal(text("failed"), "$(error) Run failed");
});
