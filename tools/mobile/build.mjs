// Build the mobile wrapper's inputs: the page bundle the Capacitor project carries, and the `dist/` webDir a device
// build syncs. It builds **the same live page** the desktop shell runs (`runner-web`'s shared `createLiveSession`),
// which is runners.md#mobile's MUST NOT: a platform difference is a host service, never a second renderer, input path
// or asset source.
//
//   node tools/mobile/build.mjs

import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertOnlyBundledDecoderWasm } from "../decoder-wasm-guard.mjs";
import { assertNoBuildOutputCollisions, hostBuildOutput } from "../build-outputs.mjs";
import { derivePlayerBundle, playerBundleOptions } from "./player-bundle.mjs";

// Browser, mobile, editor and desktop builds use the same real bundled decoder under ADR 0047.
// It is only loaded from G6-cleared dependencies; CSP allows WebAssembly and continues to forbid
// JavaScript `unsafe-eval`, foreign script origins and runtime module downloads.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
assertNoBuildOutputCollisions();
mkdirSync(join(root, "apps", "mobile"), { recursive: true });
const mobile = join(root, "packages", "runner-mobile");
const appleProof = process.env.MOBILE_APPLE_PROOF === "1";
if (appleProof && process.env.MOBILE_PROVENANCE_INSTRUMENT !== "1") {
  throw new Error("MOBILE_APPLE_PROOF requires MOBILE_PROVENANCE_INSTRUMENT=1");
}
await build({
  ...(await playerBundleOptions(root, {
    instrumented: process.env.MOBILE_PROVENANCE_INSTRUMENT === "1",
    target: appleProof ? "safari15" : "chrome120",
  })),
  outfile: hostBuildOutput(root, "mobile", "player-mobile.js"),
});


// The AudioWorklet module the mobile player loads from `apps/mobile/audio-worklet.js`.
await build({
  entryPoints: [join(root, "packages/runner-web/src/audio-worklet.ts")],
  outfile: hostBuildOutput(root, "mobile", "audio-worklet.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: appleProof ? "safari15" : "chrome120",
  logLevel: "warning",
});
assertOnlyBundledDecoderWasm([
  hostBuildOutput(root, "mobile", "player-mobile.js"),
  hostBuildOutput(root, "mobile", "audio-worklet.js"),
]);

// The webDir Capacitor syncs into the native projects: the page, its bundle, the bundled-asset list and the assets themselves.
mkdirSync(join(mobile, "dist"), { recursive: true });
cpSync(join(mobile, "app", "player.html"), join(mobile, "dist", "index.html"));
const mobileAppAssets = join(mobile, "dist", "apps", "mobile");
mkdirSync(mobileAppAssets, { recursive: true });
cpSync(hostBuildOutput(root, "mobile", "player-mobile.js"), join(mobileAppAssets, "player-mobile.js"));
cpSync(hostBuildOutput(root, "mobile", "audio-worklet.js"), join(mobileAppAssets, "audio-worklet.js"));
const provenanceManifestPath = join(mobileAppAssets, "audio-worklet.provenance.json");
const rawWasmControlPath = join(mobileAppAssets, "raw-wasm-control.wasm");
const originalPlayerMemberPath = join(mobileAppAssets, "player-mobile.original.js");
const appleProofBootstrapPath = join(mobileAppAssets, "apple-host-audio-proof-bootstrap.js");
const appleProofManifestPath = join(mobileAppAssets, "apple-host-audio-proof.json");
// Proof-only files must not survive into an ordinary build that reuses this dist directory.
rmSync(provenanceManifestPath, { force: true });
rmSync(rawWasmControlPath, { force: true });
rmSync(originalPlayerMemberPath, { force: true });
rmSync(appleProofBootstrapPath, { force: true });
rmSync(appleProofManifestPath, { force: true });
if (appleProof) {
  await build({
    entryPoints: [join(here, "apple-host-audio-proof-bootstrap.mjs")],
    outfile: appleProofBootstrapPath,
    bundle: true,
    format: "esm",
    platform: "browser",
    nodePaths: [join(mobile, "node_modules")],
    target: "safari15",
    logLevel: "warning",
  });
  const indexPath = join(mobile, "dist", "index.html");
  const index = readFileSync(indexPath, "utf8");
  const playerScript = '    <script src="/apps/mobile/player-mobile.js"></script>';
  if (!index.includes(playerScript)) throw new Error("proof-only Apple player script insertion point changed");
  writeFileSync(indexPath, index.replace(playerScript,
    '    <script type="module" src="/apps/mobile/apple-host-audio-proof-bootstrap.js"></script>'));
}

// A proof-only build may prepend WebAssembly provenance instrumentation to the packaged worklet. The seam sits after
// bundling and before packaging, so the shipped build and CSP are untouched: the ordinary build never sets this.
// The manifest records both digests and proves that stripping the prefix recovers the unmodified byte stream exactly.
if (process.env.MOBILE_PROVENANCE_INSTRUMENT === "1") {
  const { createHash } = await import("node:crypto");
  const { writeFileSync: writeNow } = await import("node:fs");
  const playerPath = join(mobileAppAssets, "player-mobile.js");
  const originalPlayer = await derivePlayerBundle(root, {
    instrumented: false,
    target: appleProof ? "safari15" : "chrome120",
  });
  const instrumentedPlayer = readFileSync(playerPath);
  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
  if (!instrumentedPlayer.includes(Buffer.from("__tkrMobileHostAudioProof"))
    || originalPlayer.includes(Buffer.from("__tkrMobileHostAudioProof"))) {
    throw new Error("proof instrumentation is not confined to the exact player bundle transformation");
  }
  writeNow(originalPlayerMemberPath, originalPlayer);
  const workletPath = join(mobile, "dist", "apps", "mobile", "audio-worklet.js");
  const unmodified = readFileSync(workletPath);
  const { mobileWorkletProofPrefix } = await import("./worklet-proof-observer.mjs");
  const prefix = mobileWorkletProofPrefix();
  const instrumented = Buffer.concat([prefix, unmodified]);
  const manifest = {
    schema: 1,
    artifact: "instrumented-test-only",
    note: "The running player in this APK has proof-only source instrumentation. player-mobile.original.js preserves the exact unmodified bundle for paired-APK byte comparison.",
    member: "assets/public/apps/mobile/audio-worklet.js",
    prefixBytes: prefix.length,
    unmodifiedSha256: sha256(unmodified),
    instrumentedSha256: sha256(instrumented),
    recoveredSha256: sha256(instrumented.subarray(prefix.length)),
    playerMember: "assets/public/apps/mobile/player-mobile.js",
    playerOriginalMember: "assets/public/apps/mobile/player-mobile.original.js",
    playerOriginalSha256: sha256(originalPlayer),
    playerInstrumentedSha256: sha256(instrumentedPlayer),
  };
  if (manifest.recoveredSha256 !== manifest.unmodifiedSha256) {
    throw new Error(`provenance prefix is not a pure prepend; stripping it did not recover the production worklet: ${JSON.stringify(manifest)}`);
  }
  writeNow(workletPath, instrumented);
  writeNow(provenanceManifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  // Give Android's native asset loader a real raw-Wasm response to observe in the proof-only APK.
  writeNow(rawWasmControlPath, Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
  console.log(`instrumented mobile worklet for proof only: ${manifest.instrumentedSha256} (unmodified ${manifest.unmodifiedSha256})`);
}

// The bundled-asset list the page reads, plus the actual font/cursor files, so fetches work on a device without a dev server.
const { readdirSync } = await import("node:fs");
const folders = ["media/fonts", "media/cursors", "media/soundfonts", "stock/stock_menu", "stock/stock_battle", "stock/stock_rpg"];
const bundled = folders.flatMap((folder) => {
  mkdirSync(join(mobile, "dist", folder), { recursive: true });
  return readdirSync(join(root, folder), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const relative = `${folder}/${entry.name}`;
      cpSync(join(root, folder, entry.name), join(mobile, "dist", relative));
      return relative;
    })
    .sort();
});
writeFileSync(hostBuildOutput(root, "mobile", "bundled.json"), `${JSON.stringify({ folders, files: bundled }, null, 2)}\n`);
cpSync(hostBuildOutput(root, "mobile", "bundled.json"), join(mobile, "dist", "apps", "mobile", "bundled.json"));

// The proof lane may provide a generated SF3 package; ordinary builds use the fixture-built demo unchanged.
const demoPackage = resolve(root, process.env.MOBILE_PROOF_PACKAGE ?? join("fixtures", "packages", "demo.tpk"));
const demoDescriptor = `${demoPackage}.json`;
if (!existsSync(demoPackage) || !existsSync(demoDescriptor)) {
  throw new Error("demo.tpk and its descriptor must be built first; run `pnpm make-package fixtures/packages/demo` or `pnpm fixtures:fetch`");
}
mkdirSync(join(mobile, "dist", "public"), { recursive: true });
// The live page fetches the package and its descriptor from the webDir by the bundled name.
const demoName = "demo.tpk";
cpSync(demoPackage, join(mobile, "dist", "public", demoName));
cpSync(demoDescriptor, join(mobile, "dist", "public", `${demoName}.json`));
if (appleProof) {
  const { createHash } = await import("node:crypto");
  const proofEvidencePath = join(dirname(demoPackage), "proof.json");
  if (!existsSync(proofEvidencePath)) throw new Error("Apple proof build requires proof.json next to the generated demo.tpk");
  const packageBytes = readFileSync(demoPackage);
  const packageDescriptor = JSON.parse(readFileSync(demoDescriptor, "utf8"));
  const evidence = JSON.parse(readFileSync(proofEvidencePath, "utf8"));
  const packageSha256 = createHash("sha256").update(packageBytes).digest("hex");
  if (packageDescriptor.sha256 !== packageSha256 || evidence.package?.sha256 !== packageSha256
    || evidence.package?.size !== packageBytes.length || !Array.isArray(evidence.compressedAudio?.fixtures)) {
    throw new Error("Apple proof package, descriptor, and compressed-audio evidence do not share exact package identity");
  }
  const provenance = JSON.parse(readFileSync(provenanceManifestPath, "utf8"));
  const mobilePackage = JSON.parse(readFileSync(join(mobile, "package.json"), "utf8"));
  const rootPackage = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const capacitorConfig = JSON.parse(readFileSync(join(mobile, "capacitor.config.json"), "utf8"));
  const buildIdentity = {
    appId: capacitorConfig.appId,
    capacitorCoreVersion: mobilePackage.dependencies["@capacitor/core"],
    capacitorAppVersion: mobilePackage.dependencies["@capacitor/app"],
    capacitorDeviceVersion: mobilePackage.dependencies["@capacitor/device"],
    capacitorIosVersion: rootPackage.devDependencies["@capacitor/ios"],
    capacitorCliVersion: rootPackage.devDependencies["@capacitor/cli"],
  };
  writeFileSync(appleProofManifestPath, `${JSON.stringify({
    schema: 1,
    artifact: "apple-host-proof-instrumented-test-only",
    packageSha256,
    packageSize: packageBytes.length,
    compressedAudio: evidence.compressedAudio,
    playerSha256: provenance.playerInstrumentedSha256,
    workletSha256: provenance.instrumentedSha256,
    buildIdentity,
    provenance: {
      playerOriginalSha256: provenance.playerOriginalSha256,
      workletOriginalSha256: provenance.unmodifiedSha256,
      workletPrefixBytes: provenance.prefixBytes,
    },
  }, null, 2)}\n`);
}

console.log("built runner-mobile: apps/mobile/player-mobile.js and dist/ (the Capacitor webDir)");
void readFileSync;
