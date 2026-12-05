// The BASIC DEMO! music cues and sound effects played by the real engine, with no demo programs involved (Epic 33.6,
// #4384; docs/spec/engine/audio-media.md). A one-line script plays each shipped file the way any game would; the engine
// resolves it under Media/, decodes its header with the built-in decoders, and the audio state must show the voice on the
// right track, looping or not, at the length the family manifest records. The levels and loop seams of the same files
// are measured through the synth in packages/synth/test/starter-audio.test.ts.

import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  assetKey,
  createAssetIndex,
  createEmptyBoard,
  createEngine,
  CORE_PLUGIN,
  MEDIA_PLUGIN,
  PACKAGE_ROOT,
  writeBoard,
  type GameState,
  type InputRecord,
} from "../src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const family = join(here, "..", "..", "..", "media", "basic-demo");

type Asset = { readonly id: string; readonly kind: string; readonly file: string; readonly lengthTicks: number; readonly loop?: boolean };
const manifest = JSON.parse(readFileSync(join(family, "music-sound-title", "manifest.json"), "utf8")) as { readonly assets: readonly Asset[] };
const audio = manifest.assets.filter((asset) => asset.kind === "music" || asset.kind === "effect");

const encodedBoard = writeBoard(createEmptyBoard());
if (!encodedBoard.ok) throw new Error(encodedBoard.error.message);
const boardBytes = encodedBoard.value;

/** Play one shipped file from a game that contains nothing else, and return the track the engine shows. */
function play(asset: Asset): { track: GameState["audio"]["tracks"][number] | undefined; diagnostics: string[] } {
  const relative = asset.file.replace(/^Media\//, "");
  const files = new Map<string, Uint8Array>([
    [assetKey("Boards/start.brd"), boardBytes],
    [assetKey(asset.file), new Uint8Array(readFileSync(join(family, asset.file)))],
  ]);
  // `mediaPlay(file)` loops on the music track, so the one-shot fanfare must ask not to.
  const options = asset.kind === "effect" ? '{ track: "sfx", loop: false }' : asset.loop === true ? null : "{ loop: false }";
  const program = `mediaPlay("${relative}"${options === null ? "" : `, ${options}`})\nend()\n`;
  let latest: GameState | null = null;
  const engine = createEngine({
    seed: 31,
    assetIndex: createAssetIndex([...files.keys()]),
    assetRoot: PACKAGE_ROOT,
    initialBoard: "start.brd",
    width: 32,
    height: 32,
    maxTicks: 60,
    program,
    plugins: [{ definition: CORE_PLUGIN }, { definition: MEDIA_PLUGIN }],
    phaseRegistrations: [{ phase: "events", run: (state) => { latest = state; } }],
  });
  const diagnostics: string[] = [];
  let replies: InputRecord[] = [];
  for (let guard = 0; guard < 60; guard += 1) {
    const report = engine.advance(1, replies);
    replies = report.requests.flatMap((request) =>
      request.kind === "asset" ? [{ tick: report.tickAfter, event: { kind: "asset" as const, reqId: request.reqId, bytes: files.get(request.key) ?? null } }] : [],
    );
    for (const diagnostic of report.diagnostics) diagnostics.push(`${diagnostic.code}: ${diagnostic.message}`);
    if (report.audioCues.some((cue) => cue.kind === "media.play")) break;
  }
  const state = latest as GameState | null;
  return { track: state?.audio.tracks.find((candidate) => candidate.file === assetKey(asset.file)), diagnostics };
}

for (const asset of audio) {
  test(`the engine plays ${asset.file} from a bare script on the ${asset.kind === "music" ? "music" : "sfx"} track at its recorded length`, () => {
    const { track, diagnostics } = play(asset);
    deepEqual(diagnostics, [], "the engine reports no audio diagnostic");
    ok(track !== undefined, "a track holds the file");
    equal(track.name, asset.kind === "music" ? "music" : "sfx");
    equal(track.state, "playing");
    equal(track.lengthTicks, asset.lengthTicks, "the decoded length equals the manifest");
    equal(track.voices[0]?.loop, asset.kind === "music" ? asset.loop === true : false, "loop matches the cue's role");
  });
}
