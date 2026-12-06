import { deepEqual, equal } from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { classifyWebViewTargetClosure, createPageTracker, observePageLifecycle } from "../proof-lifecycle.mjs";

function fixturePage() {
  const context = new EventEmitter();
  const mainFrame = { url: () => "https://localhost/board?secret=removed" };
  const page = Object.assign(new EventEmitter(), {
    context: () => context,
    isClosed: () => false,
    url: () => "https://localhost/board?secret=removed",
    mainFrame: () => mainFrame,
  });
  context.pages = () => [page];
  return { page, context, mainFrame };
}

test("records bounded page, context, device and console lifecycle evidence", () => {
  const { page, context, mainFrame } = fixturePage();
  const device = Object.assign(new EventEmitter(), { serial: () => "emulator-5554" });
  let time = 100;
  const observer = observePageLifecycle(page, device, () => time++);
  page.emit("console", { type: () => "warning", text: () => "audio warning", location: () => ({ url: page.url() }) });
  page.emit("console", { type: () => "log", text: () => "ignored", location: () => ({ url: page.url() }) });
  page.emit("pageerror", new Error("renderer page error"));
  page.emit("framenavigated", mainFrame);
  page.emit("crash");
  context.emit("close");
  device.emit("close");

  const snapshot = observer.snapshot();
  equal(snapshot.pageIsClosed, false);
  equal(snapshot.contextPageCount, 1);
  equal(snapshot.deviceSerial, "emulator-5554");
  deepEqual(snapshot.events.map(({ type }) => type), [
    "observer-attached", "console", "page-error", "main-frame-navigation", "page-crash", "context-close", "device-close",
  ]);
  equal(snapshot.events[1].location, "https://localhost/board");
  equal(snapshot.events[1].message, "audio warning");
  observer.dispose();
  equal(page.listenerCount("close"), 0);
  equal(context.listenerCount("close"), 0);
  equal(device.listenerCount("close"), 0);
});

test("retains only the newest bounded lifecycle events", () => {
  const { page } = fixturePage();
  let time = 0;
  const observer = observePageLifecycle(page, null, () => time++);
  for (let index = 0; index < 70; index += 1) {
    page.emit("console", { type: () => "error", text: () => `error-${index}`, location: () => ({ url: page.url() }) });
  }
  const snapshot = observer.snapshot();
  equal(snapshot.events.length, 64);
  equal(snapshot.events[0].message, "error-6");
  equal(snapshot.events.at(-1).message, "error-69");
  observer.dispose();
});

test("a still-open page is not a target closure; Playwright cleanup appears only after teardown", () => {
  const { page, context } = fixturePage();
  const device = Object.assign(new EventEmitter(), { serial: () => "emulator-5554" });
  const observer = observePageLifecycle(page, device, () => 0);
  const before = observer.snapshot();
  // Simulate the device close that Playwright performs during cleanup: it closes the context and pages.
  context.emit("close");
  page.emit("close");
  const after = observer.snapshot();
  const running = { state: "running", pid: "2669" };
  equal(classifyWebViewTargetClosure(before, { process: running }).targetClosed, false);
  equal(classifyWebViewTargetClosure(after, { process: running }).targetClosed, true);
  observer.dispose();
});

test("replacing the tracked page disposes the old observer before the old page is closed", () => {
  const first = fixturePage();
  const second = fixturePage();
  const tracker = createPageTracker();
  tracker.set(first.page, null);
  tracker.set(second.page, null);
  // This is the production ordering: a successful replacement retires the previous observer. Removing the disposal in
  // createPageTracker makes this listener count fail even though the two pages are separate emitters.
  equal(first.page.listenerCount("close"), 0);
  equal(first.context.listenerCount("close"), 0);
  equal(second.page.listenerCount("close"), 1);
  first.page.emit("close");
  first.context.emit("close");
  const snapshot = tracker.snapshot();
  equal(snapshot.events.some(({ type }) => type === "page-close" || type === "context-close"), false);
  equal(classifyWebViewTargetClosure(snapshot, { process: { state: "running", pid: "2669" } }).targetClosed, false);
  tracker.dispose();
});

test("retiring the tracker before an intentional close leaves no stale lifecycle to classify", () => {
  const { page, context } = fixturePage();
  const tracker = createPageTracker();
  tracker.set(page, null);
  tracker.dispose();
  page.emit("close");
  context.emit("close");
  equal(tracker.snapshot(), null);
});

test("the reload catch classifies the target and the process from the same pre-teardown sample", () => {
  const { page, context } = fixturePage();
  const observer = observePageLifecycle(page, null, () => 0);
  page.emit("close");
  context.emit("close");
  const raw = { status: 0, stdout: "2669\n", stderr: "" };
  const classified = classifyWebViewTargetClosure(observer.snapshot(), {
    process: { state: "running", pid: "2669" },
    raw,
    sampledAt: "Wasm-provenance reload catch, before device teardown",
  });
  deepEqual(classified, {
    sampledAt: "Wasm-provenance reload catch, before device teardown",
    pageIsClosed: false,
    pageClosed: true,
    contextClosed: true,
    pageCrashed: false,
    targetClosed: true,
    targetUnavailable: true,
    lastUrl: "https://localhost/board",
    appProcessState: "running",
    appPidAtFailure: "2669",
    pidofRaw: { exitCode: 0, stdout: "2669\n", stderr: "" },
    eventTypes: ["observer-attached", "page-close", "context-close"],
  });
  observer.dispose();
});

test("a renderer crash and a vanished or unreadable process stay distinguishable", () => {
  const { page } = fixturePage();
  const observer = observePageLifecycle(page, null, () => 0);
  page.emit("crash");
  const crashed = classifyWebViewTargetClosure(observer.snapshot(), {
    process: { state: "absent", pid: null }, raw: { status: 1, stdout: "", stderr: "" },
  });
  equal(crashed.pageCrashed, true);
  equal(crashed.targetClosed, false);
  equal(crashed.targetUnavailable, true);
  equal(crashed.appProcessState, "absent");
  equal(crashed.appPidAtFailure, null);

  const unknown = classifyWebViewTargetClosure(observer.snapshot(), {
    process: { state: "unknown", pid: null }, raw: { status: 0, stdout: "", stderr: "adb: device offline" },
  });
  equal(unknown.appProcessState, "unknown");
  equal(unknown.appPidAtFailure, null);
  equal(unknown.pidofRaw.stderr, "adb: device offline");
  observer.dispose();
});

test("a page already closed before observation is closed without inventing a close event", () => {
  const snapshot = { pageIsClosed: true, pageUrl: null, events: [] };
  const classified = classifyWebViewTargetClosure(snapshot, {
    process: { state: "running", pid: "2669" }, sampledAt: "setup catch",
  });
  equal(classified.pageIsClosed, true);
  equal(classified.pageClosed, false);
  equal(classified.contextClosed, false);
  equal(classified.pageCrashed, false);
  equal(classified.targetClosed, true);
  equal(classified.targetUnavailable, true);
  deepEqual(classified.eventTypes, []);
});
