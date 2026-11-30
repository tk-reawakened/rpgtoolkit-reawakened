import {
  BinaryReader,
  assetKey,
  createAssetIndex,
  createEngine,
  createSpriteRuntime,
  deriveGameId,
  derivePackageIdentity,
  fileProgramRef,
  inputResetRegistration,
  loadPackage,
  PACKAGE_ROOT,
  projectScriptDialect,
  readMainFile,
  resolveProgram,
  type AssetKey,
  type AudioCue,
  type GameState,
  type HostDisplayGeometry,
  type HostFeatures,
  type InputRecord,
} from "@tk-reawakened/core";
import { catalogueEntry, parsePackageManifest } from "@tk-reawakened/runner-harness";
import { loadGameFiles } from "@tk-reawakened/runner-headless";
import { livePhaseRegistrations, markLiveResetRegistrations } from "../../../packages/runner-web/src/live-session.ts";
import { interactiveMenuBinding } from "../../../packages/runner-web/src/input-bindings.ts";

const bundledFolders = ["media/fonts", "media/cursors", "media/soundfonts", "stock/stock_menu", "stock/stock_battle", "stock/stock_rpg"] as const;

type HostGame = {
  readonly name: string;
  readonly packageBytes: Uint8Array;
  readonly viewSize: { readonly width: number; readonly height: number };
  readonly hostFeatures: HostFeatures;
  readonly displayGeometry: HostDisplayGeometry;
};

export type MatchingHeadlessResult = {
  readonly checkpoints: readonly { readonly tick: number; readonly stateHash: string }[];
  readonly audioCues: readonly AudioCue[];
  readonly gameId: string;
};

function stockCatalogue(bundled: ReadonlyMap<AssetKey, Uint8Array>) {
  const decoder = new TextDecoder();
  const entries = [];
  for (const [key, bytes] of bundled) {
    if (!/^stock\/[^/]+\/manifest\.json$/.test(key)) continue;
    const parsed = parsePackageManifest(decoder.decode(bytes), key);
    if (!parsed.ok) throw new Error(parsed.message);
    const folder = key.slice(0, key.lastIndexOf("/") + 1);
    const source = bundled.get(assetKey(folder + parsed.manifest.program.replaceAll("\\", "/")));
    if (source === undefined) throw new Error(`${key}: missing startup program ${parsed.manifest.program}`);
    entries.push(catalogueEntry(parsed.manifest, decoder.decode(source)));
  }
  return entries;
}

/** Test-only engine setup matching createLiveSession's interactive configuration and the same package inputs. */
export function runMatchingHeadlessPackage(game: HostGame, root: string, finalTick = 120): MatchingHeadlessResult {
  const packageResult = loadPackage({ kind: "tpk", name: game.name, bytes: game.packageBytes });
  if (!packageResult.ok) throw new Error(packageResult.error.message);
  const files = new Map<AssetKey, Uint8Array>();
  for (const file of packageResult.value.files) if (file.path !== "manifest.json") files.set(assetKey(file.path), file.bytes);
  const mainKey = assetKey("Main/demo.gam");
  const mainBytes = files.get(mainKey);
  if (mainBytes === undefined) throw new Error("host audio package has no Main/demo.gam");
  const main = readMainFile(new BinaryReader(mainBytes, mainKey));
  if (!main.ok) throw new Error(main.error.message);
  const gameIdentity = derivePackageIdentity(packageResult.value.files.filter(({ path }) => path !== "manifest.json"));
  const gameId = deriveGameId(mainBytes, gameIdentity);
  const index = createAssetIndex([...files.keys()]);
  const programLoader = {
    index,
    root: PACKAGE_ROOT,
    dialect: projectScriptDialect(main.value),
    read: (key: AssetKey) => files.get(key),
  };
  const interactiveInput = interactiveMenuBinding(main.value.menuKey);
  const spriteRuntime = createSpriteRuntime();
  let latest: GameState | null = null;
  const phases = livePhaseRegistrations({
    interactive: true,
    menuKey: interactiveInput.menuKey,
    pixelMovement: main.value.pixelMovement,
    programRef: (name) => resolveProgram(programLoader, name) === undefined ? null : fileProgramRef(programLoader, name),
    audioRun: (state) => { latest = state; },
  });
  const bundled = new Map<AssetKey, Uint8Array>();
  for (const folder of bundledFolders) {
    for (const [path, bytes] of loadGameFiles(`${root}/${folder}`)) bundled.set(assetKey(`${folder}/${path}`), bytes);
  }
  const engine = createEngine({
    stateHashInReports: "on-request",
    seed: 0,
    assetIndex: index,
    assetRoot: PACKAGE_ROOT,
    mainFile: mainKey,
    gameIdentity,
    startup: { presence: { hasPlayer: () => spriteRuntime.hasPlayer() }, savedGame: { load: () => ({ kind: "missing" as const }), restored: () => false } },
    width: game.viewSize.width,
    height: game.viewSize.height,
    features: game.hostFeatures,
    displayGeometry: game.displayGeometry,
    maxTicks: Number.MAX_SAFE_INTEGER,
    include: { shading: true, images: true, sprites: true },
    packageCatalogue: stockCatalogue(bundled),
    bundled,
    cameraTarget: {
      getPlayerPosition: () => {
        if (latest === null) return null;
        const actor = latest.sprites.players.find((player) => player.id === latest?.sprites.selectedPlayer)
          ?? latest.sprites.players.find((player) => player.controlled);
        return actor === undefined ? null : { x: actor.x, y: actor.y };
      },
      getEntityPosition: () => null,
    },
    input: { bindings: interactiveInput.bindings },
    resetRegistrations: markLiveResetRegistrations([inputResetRegistration()]),
    spriteRuntime,
    phaseRegistrations: phases,
    effectAppliers: [],
  });

  const audioCues: AudioCue[] = [];
  let tick = 0;
  const advance = (count: number, initialInputs: readonly InputRecord[] = [], captureCues = true): void => {
    let ticks = count;
    let inputs = [...initialInputs];
    for (let guard = 0; guard < 100_000; guard += 1) {
      const report = engine.advance(ticks, inputs);
      ticks = Math.max(0, ticks - report.ticksRun);
      inputs = [];
      tick = report.tickAfter;
      if (captureCues) audioCues.push(...report.audioCues);
      const replies: InputRecord[] = [];
      for (const request of report.requests) {
        if (request.kind === "asset") replies.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(assetKey(request.key)) ?? null } });
        else if (request.kind === "playVideo") replies.push({ tick: report.tickAfter, event: { kind: "video.ended", reqId: request.reqId } });
        else if (request.kind === "loadBlob") replies.push({ tick: report.tickAfter, event: { kind: "blob.loaded", reqId: request.reqId, bytes: null } });
        else if (request.kind === "saveBlob") replies.push({ tick: report.tickAfter, event: { kind: "blob.saved", reqId: request.reqId, ok: false } });
        else if (request.kind === "listBlobs") replies.push({ tick: report.tickAfter, event: { kind: "blob.listed", reqId: request.reqId, names: [] } });
        else if (request.kind === "extension.call") replies.push({ tick: report.tickAfter, event: { kind: "extension.result", reqId: request.reqId, result: null } });
      }
      if (report.loading || replies.length > 0) {
        inputs = replies;
        continue;
      }
      if (ticks > 0 && report.ticksRun > 0) continue;
      return;
    }
    throw new Error("matching headless live engine did not settle");
  };

  advance(0, [], false);
  advance(30);
  const checkpoints = [{ tick, stateHash: engine.stateHash() }];
  advance(1, [keyInput(30, true), keyInput(30, false)]);
  advance(29);
  checkpoints.push({ tick, stateHash: engine.stateHash() });
  advance(1, [keyInput(60, true), keyInput(60, false)]);
  advance(finalTick - 61);
  checkpoints.push({ tick, stateHash: engine.stateHash() });
  return { checkpoints, audioCues, gameId };
}

function keyInput(tick: number, down: boolean): InputRecord {
  return { tick, event: { kind: "key", name: "ENTER", code: "Enter", char: null, down } };
}
