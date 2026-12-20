// Launching and ending the built desktop editor for its Playwright proofs. One launch path, so the tracer and the
// security proof start the same application with the same arguments and the same Linux development note.

import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { electronBinary } from "./electron-binary.mjs";
import { gpuFallbackArgs } from "./gpu-retry.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

type ElectronLaunchOptions = Omit<Parameters<typeof electron.launch>[0], "executablePath">;
type ElectronLauncher = (options: ElectronLaunchOptions) => ReturnType<typeof electron.launch>;
type LaunchEditorOverrides = {
  launch?: ElectronLauncher;
  removeTemp?: typeof rmSync;
};

/** Launch the built editor (`pnpm editor:build`) at project entry, with a project, or with a directly-opened `.gam`. */
export async function launchEditor(
  project: string | null,
  userData: string,
  gameFile?: string,
  overrides: LaunchEditorOverrides = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  const launch = overrides.launch ?? ((options) => electron.launch({ ...options, executablePath: electronBinary() }));
  const app = await launch({
    args: [...gpuFallbackArgs(), join(root, "packages/host-desktop/dist"), ...(project === null ? [] : gameFile === undefined ? ["--project", project] : [gameFile]), "--user-data-dir", userData],
    env: {
      ...process.env,
      // The npm-installed Electron binary has no configured SUID sandbox helper on Linux, so the development launch
      // cannot start with the Chromium setuid sandbox; the application itself still sets `sandbox: true`. Packaged
      // launch without this switch is story 15.13's proof.
      ...(process.platform === "linux" ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}),
    },
  });
  try {
    const page = await app.firstWindow();
    return { app, page };
  } catch (error) {
    await finishEditor(app, userData, error, overrides.removeTemp);
    throw error;
  }
}

async function waitForExit(exited: Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      exited.then(() => true),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ends the app with its helper processes, then removes the temporary files. Killing only the main process leaves helpers
 * holding the folder on Windows. Cleanup is bounded so an Electron/CDP hang cannot stall the whole test lane; an app that
 * needs fallback closure or signals, or leaves temporary files behind, fails the owning test.
 */
export async function finishEditor(
  app: ElectronApplication | null,
  base: string,
  primaryFailure?: unknown,
  removeTemp: typeof rmSync = rmSync,
): Promise<void> {
  let exitStatus: "closed" | "fallback" | "signalled" | "forced" | "failed" = "closed";
  if (app !== null) {
    const child = app.process();
    let exited: Promise<void> = Promise.resolve();
    if (child.exitCode === null && child.signalCode === null) {
      exited = new Promise<void>((done) => { child.once("exit", () => done()); });
    }
    if (child.exitCode === null && child.signalCode === null) {
      // Quit through the app's normal lifecycle, allowing the window-all-closed handler to finish macOS shutdown.
      // Test projects are disposable, so dismiss any unsaved-work guard instead of blocking cleanup on a native prompt.
      void app.evaluate(({ app: electronApp, dialog }) => {
        // Window close and its beforeunload prompt are asynchronous, so keep the override until the disposable app exits.
        dialog.showMessageBoxSync = () => 1;
        electronApp.quit();
      }).catch(() => undefined);
      if (!(await waitForExit(exited, 3_000))) {
        exitStatus = "fallback";
        void app.close().catch(() => undefined);
        if (!(await waitForExit(exited, 3_000))) {
          child.kill("SIGTERM");
          exitStatus = "signalled";
          if (!(await waitForExit(exited, 2_000))) {
            child.kill("SIGKILL");
            exitStatus = "forced";
            console.warn(`Electron process ${child.pid ?? "(unknown)"} required SIGKILL during test cleanup.`);
            if (!(await waitForExit(exited, 2_000))) {
              console.warn(`Electron process ${child.pid ?? "(unknown)"} did not exit during test cleanup.`);
              exitStatus = "failed";
            }
          }
        }
      }
    }
  }
  let removalFailure: unknown;
  try {
    removeTemp(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    removalFailure = error;
    console.warn(`Left ${base} behind: ${String(error)}`);
    exitStatus = "failed";
  }
  if (exitStatus !== "closed") {
    const cleanupFailure = new Error(`Electron cleanup did not complete normally (${exitStatus}).`, { cause: removalFailure });
    if (primaryFailure !== undefined) {
      console.error(`Secondary cleanup failure after the primary test failure: ${cleanupFailure.message}`);
      return;
    }
    throw cleanupFailure;
  }
}
