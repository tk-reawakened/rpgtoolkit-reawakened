import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const synthRequire = createRequire(join(root, "packages/synth/package.json"));
const decoderPath = createRequire(synthRequire.resolve("spessasynth_core")).resolve("stb-vorbis");
const decoderBase64 = readFileSync(decoderPath, "utf8").match(/var y="([^"]+)"/)?.[1];
if (decoderBase64 === undefined) throw new Error(`bundled stb-vorbis module was not found in ${decoderPath}`);
const decoderWasm = Buffer.from(decoderBase64, "base64");
const approvedDecoderWasmSha256 = readFileSync(join(root, "packages/runner-web/test/approved-decoder-wasm.sha256"), "utf8").trim();
const actualDecoderWasmSha256 = createHash("sha256").update(decoderWasm).digest("hex");
if (actualDecoderWasmSha256 !== approvedDecoderWasmSha256) {
  throw new Error("the bundled stb-vorbis WebAssembly digest differs from the reviewed approval pin");
}

const wasmMagic = Buffer.from([0, 97, 115, 109]);

/** Assert every embedded Wasm module in each host bundle is the pinned synth decoder. */
export function assertOnlyBundledDecoderWasm(files) {
  if (!Array.isArray(files) || files.length === 0) throw new Error("at least one host bundle must be checked");
  for (const file of files) {
    const contents = readFileSync(file, "utf8");
    const modules = [...contents.matchAll(/AGFzbQ[A-Za-z0-9+/=]*/g)]
      .map((match) => Buffer.from(match[0], "base64"))
      .filter((bytes) => bytes.subarray(0, wasmMagic.length).equals(wasmMagic));
    if (modules.length === 0) throw new Error(`${file} does not embed the bundled stb-vorbis decoder`);
    if (modules.some((bytes) => !bytes.equals(decoderWasm))) {
      throw new Error(`${file} embeds WebAssembly other than the bundled stb-vorbis decoder`);
    }
  }
}
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assertOnlyBundledDecoderWasm(process.argv.slice(2));
}
