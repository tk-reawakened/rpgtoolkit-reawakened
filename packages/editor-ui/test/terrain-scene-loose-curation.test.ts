// Regression proof for #4434: a loose scene view can hold a curation port, but curation is host-gated.
// Without the host's onCurateTileset callback the curator selector and its command must not be reachable.
import { after, before, test } from "node:test";
import { ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Scene, TerrainSceneTileset, TilesetCurationPort } from "@tk-reawakened/editor-model";
import { createBrowserSession } from "../dist/brush.js";
import { createTerrainSceneAssets } from "../src/terrain-assets.ts";

let mountTerrainScene: (el: HTMLElement, props: never) => unknown;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  // The view module reads browser globals during module initialization, so load it only after registering the DOM.
  ({ mountTerrainScene } = await import("@tk-reawakened/editor-ui"));
});
after(() => GlobalRegistrator.unregister());

const scene = { contract: "scene", version: "1.0.0-pre.2", name: "Loose scene", projection: "2d", size: { width: 4, height: 3 }, floors: [{ id: "ground" }] } as unknown as Scene;
const tilesets: readonly TerrainSceneTileset[] = [{ path: "Tiles/Marsh.tkrtst", revision: "r1", terrains: [] }];
const curationPort: TilesetCurationPort = {
  dispatch: async () => { throw new Error("curation must not be dispatched without a host callback"); },
};
// A non-null brush port keeps the "Native region brush" section rendered, so only the curation guard can hide curation.
const nativeBrushes = {
  session: createBrowserSession(),
  revision: () => 1,
  prepare: async () => { throw new Error("no brush is prepared in this proof"); },
  stamp: async () => { throw new Error("no brush is stamped in this proof"); },
};
async function show(props: Record<string, unknown>): Promise<HTMLElement> {
  const el = document.createElement("div");
  document.body.append(el);
  await act(() => {
    mountTerrainScene(el, {
      document: { getSnapshot: () => ({ scene }), subscribe: () => () => undefined },
      assets: createTerrainSceneAssets({ tilesets, assetTiles: [], packs: [] }).source,
      nativeBrushes,
      curationPort,
      onChange: () => undefined,
      ...props,
    } as never);
  });
  return el;
}

const selector = (el: HTMLElement): Element | null => el.querySelector('[aria-label="Native tileset to curate"]');
const curateCommand = (el: HTMLElement): Element | null => el.querySelector('[data-command="terrain.curateNativeTileset"]');

for (const [label, props] of [
  ["omitted", {}],
  ["explicitly undefined", { onCurateTileset: undefined }],
  ["null", { onCurateTileset: null }],
] as const) {
  test(`a loose scene view whose host callback is ${label} keeps curation out of the brush section`, async () => {
    const el = await show(props);
    ok(el.querySelector('[aria-label="Native region brush"]') !== null, "the native brush section still renders for a loose scene");
    ok(selector(el) === null, "no curator selector is offered without a host callback");
    ok(curateCommand(el) === null, "no Curate control is offered without a host callback");
  });
}

test("the host callback renders the curator selector and Curate control", async () => {
  const el = await show({ onCurateTileset: () => undefined });
  ok(selector(el) !== null, "the curator selector appears when the host supplies a callback");
  ok(curateCommand(el) !== null, "the Curate control appears when the host supplies a callback");
});
