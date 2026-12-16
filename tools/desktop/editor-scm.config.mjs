import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: ".",
  testMatch: "editor-scm.spec.ts",
  outputDir: "../../test-results/editor-scm",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
});
