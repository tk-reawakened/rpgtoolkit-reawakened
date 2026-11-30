import { throws } from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertOnlyBundledDecoderWasm } from "./decoder-wasm-guard.mjs";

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

test("the host decoder guard rejects a bundle missing the approved module", () => {
  withBundle("export const player = true;", (bundle) => {
    throws(() => assertOnlyBundledDecoderWasm([bundle]), /does not embed the bundled stb-vorbis decoder/);
  });
});

test("the host decoder guard rejects a foreign Wasm module", () => {
  withBundle('const foreignWasm = "AGFzbQEAAAA=";', (bundle) => {
    throws(() => assertOnlyBundledDecoderWasm([bundle]), /WebAssembly other than the bundled stb-vorbis decoder/);
  });
});
