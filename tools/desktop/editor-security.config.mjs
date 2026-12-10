// The desktop editor's real-application security proof (15.2). One launch, then every attack the boundary must refuse:
// no Node in the page, a strict served policy, no foreign navigation or window, no remote fetch, no service worker, no
// permission beyond the clipboard, and no file request outside the bound project.
//
//   pnpm editor:build && pnpm editor:security

import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "editor-security.spec.ts",
  outputDir: "../../test-results/editor-security",
  // One Electron launch plus the adversarial probes. A cold CI runner spends most of this starting the binary; no test
  // waits longer than a second for a page-level decision.
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
});
