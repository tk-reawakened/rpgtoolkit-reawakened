import { deepEqual, equal } from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { classifyWebViewTargetClosure, observePageLifecycle } from "../proof-lifecycle.mjs";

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

test("a failed proof classifies a closed target without changing its pid evidence", () => {
  const { page, context } = fixturePage();
  const observer = observePageLifecycle(page, null, () => 0);
  page.emit("close");
  context.emit("close");
  const pidof = { status: 0, stdout: "2669\n", stderr: "" };
  deepEqual(classifyWebViewTargetClosure(observer.snapshot(), pidof), {
    pageIsClosed: false,
    pageClosed: true,
    contextClosed: true,
    pageCrashed: false,
    targetClosed: true,
    lastUrl: "https://localhost/board",
    appPidAtFailure: "2669",
    pidofExitCode: 0,
    pidofStderr: "",
    eventTypes: ["observer-attached", "page-close", "context-close"],
  });
  observer.dispose();
});

test("a failed proof distinguishes a renderer crash and a vanished app process", () => {
  const { page } = fixturePage();
  const observer = observePageLifecycle(page, null, () => 0);
  page.emit("crash");
  const classified = classifyWebViewTargetClosure(observer.snapshot(), { status: 1, stdout: "", stderr: "pidof: no process" });
  equal(classified.pageCrashed, true);
  equal(classified.targetClosed, false);
  equal(classified.appPidAtFailure, null);
  equal(classified.pidofExitCode, 1);
  equal(classified.pidofStderr, "pidof: no process");
  observer.dispose();
});
