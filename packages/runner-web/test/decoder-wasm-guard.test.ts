import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const guardPath = resolve(root, "tools/decoder-wasm-guard.mjs");

function withBundle(source: string, run: (bundle: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "tkr-decoder-wasm-guard-"));
  try {
    const bundle = join(directory, "bundle.js");
    writeFileSync(bundle, source);
    run(bundle);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function guardError(bundle: string): string {
  const result = spawnSync("node", [guardPath, bundle], { encoding: "utf8" });
  if (result.status === 0) throw new Error("expected the decoder guard to reject the bundle");
  return result.stderr;
}

test("the host decoder guard rejects a bundle missing the approved module", () => {
  withBundle("export const player = true;", (bundle) => {
    if (!guardError(bundle).includes("does not embed the bundled stb-vorbis decoder")) {
      throw new Error("the decoder guard did not report a missing module");
    }
  });
});

test("the host decoder guard rejects a foreign Wasm module", () => {
  withBundle('const foreignWasm = "AGFzbQEAAAA=";', (bundle) => {
    if (!guardError(bundle).includes("WebAssembly other than the bundled stb-vorbis decoder")) {
      throw new Error("the decoder guard did not report a foreign module");
    }
  });
});
