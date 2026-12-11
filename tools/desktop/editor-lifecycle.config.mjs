// The desktop editor's real-application lifecycle proof (15.3): outside changes seen through the real watcher, and the
// system save window (stubbed) held to the project.
//
//   pnpm editor:build && pnpm editor:lifecycle

import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "editor-lifecycle.spec.ts",
  outputDir: "../../test-results/editor-lifecycle",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
});
