import { classifyProcess } from "./proof-process.mjs";
import { classifyWebViewTargetClosure } from "./proof-lifecycle.mjs";

const MAX_ERROR_TEXT = 500;

// CI run 47693422738 (#4809): during the Wasm-provenance reload the Playwright page and context closed (no page-crash), the
// app (pid 2474) and its WebView renderer kept running and logging, and `adb shell pidof` immediately afterwards answered
// `adb: device offline`. The host-side adb transport that carries the DevTools socket dropped; the WebView did not die.
// Reconnecting to the SAME still-running process is therefore safe, and anything else (a crash, a different or absent
// process, an adb transport that does not come back) must still fail the proof.
export const TARGET_RECOVERY_DEVICE_TIMEOUT_MS = 30_000;
export const TARGET_RECOVERY_PROCESS_TIMEOUT_MS = 15_000;
const PROCESS_POLL_MS = 1_000;

function boundedError(error) {
  return String(error instanceof Error ? error.stack ?? error.message : error).slice(0, MAX_ERROR_TEXT);
}

/**
 * Run `attempt` once. If it fails because the WebView target closed (not crashed) while the exact app process that was
 * attached is still running, wait (bounded) for adb to come back, reattach through `reconnect`, and run `attempt` once more.
 * A second failure, or any failure whose evidence is not a plain target closure of the same process, rethrows the failure
 * unchanged. Nothing here loops: there is exactly one recovery.
 *
 * `expectedPid` is the app pid recorded by the last successful attach. Without it there is nothing to prove the process is
 * the same one, so no recovery is attempted.
 *
 * Returns `{ value, attempts }`; `attempts` (the caller's array when supplied, so it survives a throw) holds the pre-teardown target/process sample and the recovery decision for each
 * failed attempt, so a recovered run is visible in the artifact instead of looking like a clean pass.
 */
export async function runWithClosedTargetRecovery({
  attempt,
  snapshot,
  sampleProcess,
  waitForDevice,
  reconnect,
  expectedPid,
  sampledAt,
  now = Date.now,
  delay,
  log = () => {},
  deviceTimeoutMs = TARGET_RECOVERY_DEVICE_TIMEOUT_MS,
  processTimeoutMs = TARGET_RECOVERY_PROCESS_TIMEOUT_MS,
  attempts = [],
}) {
  for (let attemptNumber = 1; attemptNumber <= 2; attemptNumber += 1) {
    try {
      return { value: await attempt(attemptNumber), attempts };
    } catch (error) {
      // Sampled before any teardown: closing the device would make a healthy page look closed.
      const raw = sampleProcess();
      const closure = classifyWebViewTargetClosure(snapshot(), {
        process: classifyProcess(raw),
        raw,
        sampledAt: `${sampledAt}, attempt ${attemptNumber}`,
      });
      const record = { attempt: attemptNumber, error: boundedError(error), closure, recovery: null };
      attempts.push(record);
      const refuse = (reason) => {
        record.recovery = { outcome: "refused", reason };
        throw error;
      };
      if (attemptNumber === 2) return refuse("the retried attempt failed; recovery runs once");
      if (!closure.targetClosed) return refuse("the target did not close");
      if (closure.pageCrashed) return refuse("the page crashed; a crash is not a transport drop");
      if (expectedPid === null || expectedPid === undefined) return refuse("no attached app pid was recorded");

      const startedAt = now();
      const device = waitForDevice(deviceTimeoutMs);
      if (device.status !== 0) {
        return refuse(`adb did not return within ${deviceTimeoutMs}ms: ${device.stderr || device.stdout || `exit ${device.status}`}`);
      }
      let process = classifyProcess(sampleProcess());
      while (process.state === "unknown" && now() - startedAt < deviceTimeoutMs + processTimeoutMs) {
        await delay(PROCESS_POLL_MS);
        process = classifyProcess(sampleProcess());
      }
      if (process.state !== "running" || String(process.pid) !== String(expectedPid)) {
        return refuse(`app process is ${process.state}${process.pid === null ? "" : ` (${process.pid})`}, not the attached ${expectedPid}`);
      }
      log(`Android WebView target closed in "${sampledAt}" while app pid ${expectedPid} kept running; reattaching once`);
      try {
        await reconnect();
      } catch (reconnectError) {
        record.recovery = { outcome: "reattach-failed", error: boundedError(reconnectError), waitedMs: now() - startedAt };
        const failure = new Error(`WebView reattach after a closed target failed: ${boundedError(reconnectError)}; original failure: ${boundedError(error)}`,
          { cause: error });
        throw failure;
      }
      record.recovery = { outcome: "reattached", pid: String(expectedPid), waitedMs: now() - startedAt };
    }
  }
  throw new Error("unreachable: the recovery loop always returns or throws");
}
