import { deepEqual, equal, throws } from "node:assert/strict";
import { test } from "node:test";
import { approveMediaProjection, selectMediaProjectionControl } from "../native-audio-proof.mjs";

const nextScreen = `<hierarchy><node package="com.android.systemui" text="Next" content-desc="" bounds="[815,1334][975,1460]" /><node package="com.android.systemui" text="Start" content-desc="" bounds="[598,1334][794,1460]" /></hierarchy>`;
const playerTaskScreen = `<hierarchy><node package="com.android.systemui" text="" content-desc="TK Reawakened" clickable="true" bounds="[100,200][300,400]"><node package="com.android.systemui" text="" bounds="[120,220][280,380]" /></node></hierarchy>`;

test("advances the Android one-app screen-share consent before selecting the player task", () => {
  deepEqual(selectMediaProjectionControl(nextScreen, "TK Reawakened"), {
    x: 895, y: 1397, label: "Next", action: "next",
  });
});

test("selects only the exact clickable SystemUI player task", () => {
  deepEqual(selectMediaProjectionControl(playerTaskScreen, "TK Reawakened"), {
    x: 200, y: 300, label: "TK Reawakened", action: "select-task",
  });
  equal(selectMediaProjectionControl(`<hierarchy><node package="other.app" text="TK Reawakened" clickable="true" bounds="[100,200][300,400]" /></hierarchy>`, "TK Reawakened"), null);
});

test("approves Next once, selects the player task, and waits for capture-service acknowledgement", async () => {
  const snapshots = [nextScreen, nextScreen, playerTaskScreen];
  const taps = [];
  let snapshotIndex = 0;
  let acknowledgementChecks = 0;
  const runAdb = (...args) => {
    if (args[1] === "uiautomator") return { status: 0, stdout: "" };
    if (args[1] === "cat" && args[2] === "/sdcard/tkr-audio-consent.xml") {
      return { status: 0, stdout: snapshots[Math.min(snapshotIndex++, snapshots.length - 1)] };
    }
    if (args[1] === "run-as") {
      acknowledgementChecks += 1;
      return acknowledgementChecks === 1
        ? { status: 1, stdout: "" }
        : { status: 0, stdout: JSON.stringify({ status: "recording" }) };
    }
    return { status: 0, stdout: "" };
  };
  const action = await approveMediaProjection({
    adb: (...args) => taps.push(args),
    runAdb,
    playerAppLabel: "TK Reawakened",
    timeoutMs: 5000,
  });
  equal(action, "TK Reawakened");
  deepEqual(taps, [
    ["shell", "input", "tap", "895", "1397"],
    ["shell", "input", "tap", "200", "300"],
  ]);
  equal(acknowledgementChecks, 2);
});

test("selects a recognized Start control only after the Next step is absent", () => {
  const hierarchy = `<hierarchy><node package="com.android.systemui" text="Start now" content-desc="" bounds="[100,200][300,260]" /></hierarchy>`;
  deepEqual(selectMediaProjectionControl(hierarchy, "TK Reawakened"), {
    x: 200, y: 230, label: "Start now", action: "start",
  });
  equal(selectMediaProjectionControl(`<hierarchy><node package="com.android.systemui" text="Cancel" /></hierarchy>`, "TK Reawakened"), null);
  throws(() => selectMediaProjectionControl(`<hierarchy><node package="com.android.systemui" text="Next" content-desc="" /></hierarchy>`, "TK Reawakened"), /no bounds/);
});
