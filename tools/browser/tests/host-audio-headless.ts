import {
  BinaryReader,
  assetKey,
  deriveGameId,
  derivePackageIdentity,
  loadPackage,
  projectScriptDialect,
  readDistributionManifest,
  readMainFile,
  type AssetKey,
  type AudioCue,
  type HostDisplayGeometry,
  type HostFeatures,
} from "@tk-reawakened/core";
import {
  runClosingGame,
  type ClosingGamePlan,
  type ClosingPlan,
} from "@tk-reawakened/runner-harness";
import { loadGameFiles } from "@tk-reawakened/runner-headless";

const bundledFolders = [
  "media/fonts",
  "media/cursors",
  "media/soundfonts",
  "stock/stock_menu",
  "stock/stock_battle",
  "stock/stock_rpg",
] as const;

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

/** Run the same package through the production closing-suite harness and its real audio null sink. */
export function runMatchingHeadlessPackage(
  game: HostGame,
  root: string,
  finalTick: number,
  options: { readonly interactive?: boolean } = {},
): MatchingHeadlessResult {
  const loaded = loadPackage({ kind: "tpk", name: game.name, bytes: game.packageBytes });
  if (!loaded.ok) throw new Error(loaded.error.message);
  const distribution = readDistributionManifest(loaded.value);
  if (!distribution.ok) throw new Error(distribution.error.message);

  const files = new Map<AssetKey, Uint8Array>();
  for (const file of loaded.value.files) if (file.path !== "manifest.json") files.set(assetKey(file.path), file.bytes);
  const mainPath = distribution.value.main;
  const mainKey = assetKey(mainPath);
  const mainBytes = files.get(mainKey);
  if (mainBytes === undefined) throw new Error(`host audio package has no ${mainPath}`);
  const main = readMainFile(new BinaryReader(mainBytes, mainPath));
  if (!main.ok) throw new Error(main.error.message);
  const gameIdentity = derivePackageIdentity(loaded.value.files.filter(({ path }) => path !== "manifest.json"));
  const gameId = deriveGameId(mainBytes, gameIdentity);

  const bundled = new Map<AssetKey, Uint8Array>();
  for (const folder of bundledFolders) {
    for (const [path, bytes] of loadGameFiles(`${root}/${folder}`)) bundled.set(assetKey(`${folder}/${path}`), bytes);
  }

  const closingGame: ClosingGamePlan = {
    name: game.name.replace(/\.tpk$/i, ""),
    dialect: projectScriptDialect(main.value),
    main: { file: mainPath },
    expect: { outcome: "boots" },
  };
  const plan: ClosingPlan = {
    schema: 1,
    seed: 0,
    width: game.viewSize.width,
    height: game.viewSize.height,
    maxTicks: finalTick,
    bundled: ["media/fonts", "media/cursors", "media/soundfonts"],
    batches: [1],
    keys: [
      { tick: 30, name: "ENTER", code: "Enter" },
      { tick: 60, name: "ENTER", code: "Enter" },
    ],
    frames: [
      { label: "tick-30", tick: 30 },
      { label: "tick-60", tick: 60 },
      { label: `tick-${finalTick}`, tick: finalTick },
    ],
    games: [closingGame],
  };
  const run = runClosingGame(plan, closingGame, files, bundled, {
    captureAudio: true,
    ...(options.interactive === false ? {} : {
      interactiveRuntime: { features: game.hostFeatures, displayGeometry: game.displayGeometry },
    }),
  });
  const knownUnresolvedStockPlugins = [
    { code: "plugin.unresolved", file: "main/demo.gam", line: 0, message: 'manifest id "stock_battle" has no matching host package definition' },
    { code: "plugin.unresolved", file: "main/demo.gam", line: 1, message: 'manifest id "stock_menu" has no matching host package definition' },
  ];
  const expectedDiagnostics = run.record.diagnostics.length === 0
    || JSON.stringify(run.record.diagnostics) === JSON.stringify(knownUnresolvedStockPlugins);
  if (run.record.ticks !== finalTick || run.record.board !== "boards/start.brd"
    || !expectedDiagnostics || run.record.outcome === "stopped") {
    throw new Error(`production headless runner ended ${game.name} at tick ${run.record.ticks} with ${run.record.outcome}: ${JSON.stringify(run.record.diagnostics)}`);
  }
  if (run.batchProblems.length > 0) throw new Error(`production headless runner batch mismatch: ${run.batchProblems.join("; ")}`);
  return { checkpoints: run.record.checkpoints, audioCues: run.audioCues, gameId };
}
