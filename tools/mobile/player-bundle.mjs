// The one esbuild configuration for the mobile player bundle. `build.mjs` ships it, and the native audio proof
// re-derives both variants from the checked-out sources so that APK parity never trusts bytes or digests supplied by
// the APK under test (#3673): the baseline APK must carry exactly the ordinary bundle, and the proof APK exactly the
// bundle produced by the reviewed source transformation in `host-audio-proof-instrumentation.mjs`.
import { build } from "esbuild";
import { join } from "node:path";

export async function playerBundleOptions(root, { instrumented, target = "chrome120" }) {
  const plugins = instrumented
    ? [(await import("./host-audio-proof-instrumentation.mjs")).mobileHostAudioProofPlugin()]
    : [];
  return {
    absWorkingDir: root,
    entryPoints: [join(root, "packages", "runner-mobile", "app", "player.ts")],
    bundle: true,
    format: "iife",
    platform: "browser",
    target,
    logLevel: "warning",
    plugins,
  };
}

/** Build the player bundle in memory from the sources under `root`; the caller compares it with packaged bytes. */
export async function derivePlayerBundle(root, { instrumented, target = "chrome120" }) {
  const result = await build({ ...(await playerBundleOptions(root, { instrumented, target })), outfile: "player-mobile.js", write: false });
  if (result.outputFiles.length !== 1) throw new Error(`player bundle derivation produced ${result.outputFiles.length} files`);
  return Buffer.from(result.outputFiles[0].contents);
}
