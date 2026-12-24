// The one rule for edits and saves, checked the same way in every editor that has ordinary boxes (Epic 35, #5012;
// docs/editor-features.md "One rule for edits and saves"): a save takes the text of the box still being typed in, and a
// value the file cannot store stops the save, stays in its box, and has "Discard unapplied text" beside it.
import { equal, ok } from "node:assert/strict";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { TILE_BITMAP_MAGIC, writeEnemy, writeTileBitmap } from "@tk-reawakened/core";
import {
  createDocumentIdentity, createPendingEdits, newAnimationBytes, openAnimationDocument, openSpriteDocument, openTileAnimationDocument,
  openTileBitmapDocument, newTileAnimationBytes, previewTileAnimation, previewTileBitmap, type PendingEdits,
} from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { mount as mountEditor, ViewHandle } from "../src/index.ts";
import { exampleCharacter, exampleItem } from "./fixtures.ts";

let mount!: typeof mountEditor;
let act!: (callback: () => void | Promise<void>) => void | Promise<void>;
before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});
after(() => GlobalRegistrator.unregister());

type Host = ReturnType<typeof createMemoryPlatformServices>;
type MountedDocument = Parameters<typeof mountEditor>[1]["document"];
interface Opened { readonly document: MountedDocument; readonly value: () => unknown }
interface Case {
  readonly name: string;
  readonly path: string;
  readonly bytes: () => Uint8Array;
  readonly open: (host: Host, path: string) => Promise<Opened>;
  /** The box's label, or its accessible name. */
  readonly box: string;
  readonly good: readonly [text: string, value: unknown];
  readonly bad: string;
}

const identity = (path: string) => createDocumentIdentity("memory-project", path);
const sprite = (kind: "character" | "item" | "enemy", value: (snapshot: Record<string, any>) => unknown): Case["open"] => async (host, path) => {
  const opened = await openSpriteDocument(kind, host.fs, identity(path));
  ok(opened.ok);
  return { document: opened.document as MountedDocument, value: () => value(opened.document.getSnapshot() as unknown as Record<string, any>) };
};

const exampleEnemy = (): Uint8Array => {
  const written = writeEnemy({
    magic: "RPGTLKIT ENEMY", major: 2, minor: 1, name: "Bog Wisp", hp: 44, smp: 18, fp: 9, dp: 3, canRun: 1, criticalOn: 20, criticalBy: 30,
    specialMoves: [""], weaknesses: [""], strengths: [""], aiLevel: 2, customAi: 0, aiProgram: "", experienceReward: 17, goldReward: 6,
    defeatProgram: "", runAwayProgram: "", stances: ["", "", "", "", "", ""], customStances: [], residue: new Uint8Array(0),
  });
  ok(written.ok);
  return written.value;
};
const exampleTileBitmap = (): Uint8Array => {
  const cells = Array.from({ length: 9 }, () => ({ tile: "", r: 0, g: 0, b: 0 }));
  const written = writeTileBitmap({ magic: TILE_BITMAP_MAGIC, major: 3, minor: 0, width: 2, height: 2, cells, residue: new Uint8Array(0) });
  ok(written.ok);
  return written.value;
};

const CASES: readonly Case[] = [
  { name: "character number", path: "Chrs/hero.tem", bytes: exampleCharacter, box: "Level", good: ["7", 7], bad: "1.5", open: sprite("character", (snapshot) => snapshot["character"].stats.level) },
  { name: "character special move", path: "Chrs/hero.tem", bytes: exampleCharacter, box: "Minimum level", good: ["7", 7], bad: "1.5", open: sprite("character", (snapshot) => snapshot["character"].specialMoves[1].minLevel) },
  { name: "item", path: "Item/chest.itm", bytes: exampleItem, box: "Buy price", good: ["7", 7], bad: "1.5", open: sprite("item", (snapshot) => snapshot["item"].buyPrice) },
  { name: "enemy", path: "Enemy/bog.ene", bytes: exampleEnemy, box: "Gold reward", good: ["7", 7], bad: "1.5", open: sprite("enemy", (snapshot) => snapshot["enemy"].goldReward) },
  { name: "animation", path: "Misc/walk.anm", bytes: newAnimationBytes, box: "Canvas width", good: ["48", 48], bad: "1.5", open: async (host, path) => {
    const opened = await openAnimationDocument(host.fs, identity(path));
    ok(opened.ok);
    return { document: opened.document as MountedDocument, value: () => opened.document.getSnapshot().width };
  } },
  { name: "tile bitmap", path: "Bitmap/house.tbm", bytes: exampleTileBitmap, box: "Width in tiles", good: ["3", 3], bad: "1.5", open: async (host, path) => {
    const opened = await openTileBitmapDocument(host.fs, identity(path));
    ok(opened.ok);
    const doc = opened.document;
    const view = { kind: doc.kind, identity: doc.identity, getSnapshot: () => doc.getSnapshot(), subscribe: (heard: () => void) => doc.subscribe(heard), apply: (command: never) => doc.apply(command),
      save: () => doc.save(), resolveConflict: (choice: never) => doc.resolveConflict(choice), preview: () => previewTileBitmap(host.fs, "memory-project", doc.serialize(), path) };
    return { document: view as unknown as MountedDocument, value: () => doc.getSnapshot().width };
  } },
  { name: "tile animation", path: "Tiles/flow.tan", bytes: newTileAnimationBytes, box: "Speed (frames per second)", good: ["7", 7], bad: "1.5", open: async (host, path) => {
    const opened = await openTileAnimationDocument(host.fs, identity(path));
    ok(opened.ok);
    const doc = opened.document;
    const view = { kind: doc.kind, identity: doc.identity, getSnapshot: () => doc.getSnapshot(), subscribe: (heard: () => void) => doc.subscribe(heard), apply: (command: never) => doc.apply(command),
      save: () => doc.save(), resolveConflict: (choice: never) => doc.resolveConflict(choice), preview: () => previewTileAnimation(host.fs, "memory-project", doc.getSnapshot().frames, path) };
    return { document: view as unknown as MountedDocument, value: () => doc.getSnapshot().speed };
  } },
];

const labelText = (label: Element): string => [...label.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join("").trim();

async function show(entry: Case): Promise<{ root: HTMLElement; opened: Opened; pendingEdits: PendingEdits; host: Host; field: () => HTMLInputElement; done: () => void }> {
  const host = createMemoryPlatformServices({ files: { [entry.path]: entry.bytes() } });
  const opened = await entry.open(host, entry.path);
  const pendingEdits = createPendingEdits();
  const root = document.createElement("div");
  document.body.append(root);
  let handle: ViewHandle | undefined;
  await act(() => { handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host, pendingEdits }); });
  const field = (): HTMLInputElement => {
    const named = root.querySelector<HTMLInputElement>(`input[aria-label="${entry.box}"]`);
    if (named !== null) return named;
    const label = [...root.querySelectorAll("label")].find((candidate) => labelText(candidate) === entry.box);
    const found = label?.htmlFor ? root.querySelector<HTMLInputElement>(`[id="${label.htmlFor}"]`) : label?.querySelector("input");
    ok(found, `${entry.name} has a box named ${entry.box}`);
    return found;
  };
  return { root, opened, pendingEdits, host, field, done: () => { handle!.dispose(); root.remove(); } };
}

const type = (field: HTMLInputElement, text: string): void | Promise<void> => act(async () => {
  field.focus();
  field.value = text;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
});
const leave = (field: HTMLInputElement): void | Promise<void> => act(async () => {
  field.dispatchEvent(new Event("change", { bubbles: true }));
  field.blur();
  await new Promise((resolve) => setTimeout(resolve, 0));
});

for (const entry of CASES) {
  test(`${entry.name}: a save takes the text of the box still being typed in`, async () => {
    const { opened, pendingEdits, field, done } = await show(entry);
    await type(field(), entry.good[0]);
    let outcome: Awaited<ReturnType<PendingEdits["settle"]>> | undefined;
    await act(async () => { outcome = await pendingEdits.settle("explicit"); });
    equal(outcome?.ok, true);
    equal(opened.value(), entry.good[1]);
    equal(pendingEdits.holdsDraft(), false, "nothing is left out of the document");
    done();
  });

  test(`${entry.name}: a value the file cannot store stops the save and can be discarded`, async () => {
    const { root, opened, pendingEdits, field, done } = await show(entry);
    const before = opened.value();
    const shown = field().value;
    await type(field(), entry.bad);
    await leave(field());
    let outcome: Awaited<ReturnType<PendingEdits["settle"]>> | undefined;
    await act(async () => { outcome = await pendingEdits.settle("explicit"); });
    equal(outcome?.ok, false, "the save is refused");
    equal(opened.value(), before);
    equal(field().value, entry.bad, "the text stays to be corrected");
    equal(field().getAttribute("aria-invalid"), "true");
    equal(pendingEdits.holdsDraft(), true, "closing asks first");
    const discard = [...root.querySelectorAll("button")].filter((button) => button.textContent === "Discard unapplied text" && !button.disabled);
    equal(discard.length, 1);
    await act(async () => { discard[0]!.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    equal(field().value, shown);
    equal(pendingEdits.holdsDraft(), false);
    await act(async () => { outcome = await pendingEdits.settle("explicit"); });
    equal(outcome?.ok, true);
    equal(opened.document.getSnapshot().dirty, false, "discarding makes no edit");
    done();
  });
}
