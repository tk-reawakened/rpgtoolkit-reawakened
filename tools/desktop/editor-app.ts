// Launching and ending the built desktop editor for its Playwright proofs. One launch path, so the tracer and the
// security proof start the same application with the same arguments and the same Linux development note.

import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { electronBinary } from "./electron-binary.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Launch the built editor (`pnpm editor:build`) at project entry, with a project, or with a directly-opened `.gam`. */
export async function launchEditor(project: string | null, userData: string, gameFile?: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    executablePath: electronBinary(),
    args: [join(root, "packages/host-desktop/dist"), ...(project === null ? [] : gameFile === undefined ? ["--project", project] : [gameFile]), "--user-data-dir", userData],
    env: {
      ...process.env,
      // The npm-installed Electron binary has no configured SUID sandbox helper on Linux, so the development launch
      // cannot start with the Chromium setuid sandbox; the application itself still sets `sandbox: true`. Packaged
      // launch without this switch is story 15.13's proof.
      ...(process.platform === "linux" ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}),
    },
  });
  const page = await app.firstWindow();
  return { app, page };
}

/**
 * Ends the app with its helper processes, then removes the temporary files. Killing only the main process leaves helpers
 * holding the folder on Windows. A cleanup failure is reported, never thrown: thrown from `finally`, it would replace the
 * test's own failure.
 */
export async function finishEditor(app: ElectronApplication | null, base: string): Promise<void> {
  if (app !== null) {
    const child = app.process();
    let exited: Promise<void> = Promise.resolve();
    if (child.exitCode === null && child.signalCode === null) {
      // The package compiles against ES2022, which does not declare `Promise.withResolvers`.
      exited = new Promise<void>((done) => { child.once("exit", () => done()); });
    }
    // `exit` asks no unsaved-work question. The connection may close before it answers.
    await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => undefined);
    await exited;
  }
  try {
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    console.warn(`Left ${base} behind: ${String(error)}`);
  }
}
