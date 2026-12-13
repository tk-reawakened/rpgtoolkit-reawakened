// The desktop editor's real-application proof (15.1). Separate from the browser lane: it needs no web server.
//
//   pnpm editor:build && pnpm editor:tracer

import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: ["editor-tracer.spec.ts", "editor-menu.spec.ts", "close-race-probe.spec.ts"],
  outputDir: "../../test-results/editor-tracer",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
});
