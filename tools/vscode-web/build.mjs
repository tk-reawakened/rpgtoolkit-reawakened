// Bundles the harness extension entries plus the real VS Code WebView audio proof assets (#950, #3683):
//
//   extensions/editor/dist/web-tests.js    the editor-host test module (CommonJS; the web
//                                          worker host refuses ES modules)
//   tools/vscode-web/fixtures/minimal-extension/dist/extension.js
//                                          the probe extension, in the format named by
//                                          `PROBE_FORMAT` (`cjs` by default, `iife` to
//                                          reproduce the "activate never runs" symptom)
//
// `vscode` is the host's own module in both cases, so it stays external.

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");

// 1. The extension-host test module runs inside the editor extension, the owner of the
// production player and its webview resources. It must be CommonJS.
const extensionDist = join(root, "extensions", "editor", "dist");
mkdirSync(extensionDist, { recursive: true });
await build({
  entryPoints: [join(here, "tests", "index.ts")],
  outfile: join(extensionDist, "web-tests.js"),
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2022",
  external: ["vscode"],
  sourcemap: true,
  logLevel: "warning",
});
console.log(`Built the VS Code web test module at ${resolve(extensionDist, "web-tests.js")}`);
// The runtime test exercises player.js plus the production AudioWorklet and decode-worker URIs.
const editorDist = join(root, "extensions", "editor", "dist");
const audioProofDir = join(editorDist, "sf3-webview-probe");
mkdirSync(audioProofDir, { recursive: true });
for (const [source, target] of [
  ["packages/synth/test/fixtures/test-minimal.sf3", "test-minimal.sf3"],
  ["media/soundfonts/TK-16.sf2", "TK-16.sf2"],
  ["packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid", "midi0-480-default-tempo.mid"],
  ["fixtures/packages/demo.tpk", "demo.tpk"],
]) {
  copyFileSync(join(root, source), join(audioProofDir, target));
}
const synthRequire = createRequire(join(root, "packages", "synth", "package.json"));
const decoderPath = createRequire(synthRequire.resolve("spessasynth_core")).resolve("stb-vorbis");
const decoderSource = readFileSync(decoderPath, "utf8");
const decoderWasm = decoderSource.match(/var y="([^"]+)"/)?.[1];
if (decoderWasm === undefined) throw new Error(`bundled stb-vorbis module was not found in ${decoderPath}`);
const decoderBytes = Buffer.from(decoderWasm, "base64");
writeFileSync(join(audioProofDir, "decoder.wasm"), decoderBytes);
const wasmMagic = Buffer.from([0, 97, 115, 109]);
for (const file of ["player.js", "audio-worklet.js", "decode-worker.js"]) {
  const modules = [...readFileSync(join(editorDist, file), "utf8").matchAll(/AGFzbQ[A-Za-z0-9+/=]*/g)]
    .map((match) => Buffer.from(match[0], "base64"))
    .filter((bytes) => bytes.subarray(0, wasmMagic.length).equals(wasmMagic));
  if (modules.length === 0 || modules.some((bytes) => !bytes.equals(decoderBytes))) {
    throw new Error(`${file} must contain only the exact bundled stb-vorbis WebAssembly module`);
  }
}

// Instrument only generated test artifacts; repeated builds replace, rather than duplicate, the test prelude.
function prependTestBanner(bundlePath, bannerPath) {
  const banner = readFileSync(bannerPath);
  const prefix = Buffer.concat([banner, Buffer.from("\n")]);
  let bundle = readFileSync(bundlePath);
  while (bundle.subarray(0, prefix.length).equals(prefix)) bundle = bundle.subarray(prefix.length);
  writeFileSync(bundlePath, Buffer.concat([prefix, bundle]));
}
prependTestBanner(
  join(editorDist, "audio-worklet.js"),
  join(root, "packages", "runner-web", "test", "worklet-wasm-source-banner.js"),
);
prependTestBanner(
  join(editorDist, "decode-worker.js"),
  join(root, "packages", "runner-web", "test", "worker-wasm-source-banner.js"),
);


// 3. The probe's control test, which lives inside the probe's own served folder.
const probeTestsDir = join(here, "fixtures", "minimal-extension", "dist");
mkdirSync(probeTestsDir, { recursive: true });
await build({
  entryPoints: [join(here, "tests", "probe.ts")],
  outfile: join(probeTestsDir, "web-tests.js"),
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2022",
  external: ["vscode"],
  logLevel: "warning",
});
console.log(`Built the probe control test at ${resolve(probeTestsDir, "web-tests.js")}`);

// 4. The probe extension, in the requested module format.
const probeFormat = process.env.PROBE_FORMAT ?? "cjs";
if (probeFormat !== "cjs" && probeFormat !== "iife") throw new Error(`PROBE_FORMAT must be cjs or iife, got ${probeFormat}`);
const probeDist = join(here, "fixtures", "minimal-extension", "dist");
await build({
  entryPoints: [join(here, "fixtures", "minimal-extension", "src", "extension.js")],
  outfile: join(probeDist, "extension.js"),
  bundle: true,
  format: probeFormat,
  platform: "browser",
  target: "es2022",
  external: ["vscode"],
  logLevel: "warning",
});
console.log(`Built the probe extension (${probeFormat}) at ${resolve(probeDist, "extension.js")}`);
