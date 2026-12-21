// Grouped panels (story 11.30): the Game / Files navigator shares one place in the left dock. At most one member is shown,
// they share a side and a size, and the identifiers stay separate so saved layouts and commands still name each panel.
import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { createLayoutModel, DEFAULT_WORKBENCH_PANELS, type PanelDefinition } from "../src/index.ts";

const shown = (layout: ReturnType<typeof createLayoutModel>): string[] => layout.getPanels().filter((panel) => panel.visible).map((panel) => panel.id);

test("the default navigator shows Game, with Files beside it in the same group", () => {
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  deepEqual(shown(layout), ["game", "tests"]);
  deepEqual(layout.getPanels().filter((panel) => panel.group === "navigator").map((panel) => panel.id), ["game", "files"]);
});

test("showing or toggling one member hides the other; hiding the shown one leaves the navigator folded", () => {
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  layout.show("files");
  deepEqual(shown(layout), ["files", "tests"]);
  layout.toggle("game");
  deepEqual(shown(layout), ["game", "tests"]);
  layout.hide("game");
  deepEqual(shown(layout), ["tests"]);
  layout.toggle("files");
  deepEqual(shown(layout), ["files", "tests"]);
});

test("members share a side and a size", () => {
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  layout.resize("game", 64);
  layout.move("game", "right");
  const [game, files] = ["game", "files"].map((id) => layout.getPanels().find((panel) => panel.id === id)!);
  equal(game!.size, 304);
  equal(files!.size, 304);
  equal(files!.side, "right");
});

test("a layout saved before grouping, with both shown, restores with only the first member shown", () => {
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  layout.restore({ panels: [{ id: "files", side: "left", visible: true, size: 320 }, { id: "game", side: "left", visible: true, size: 240 }] });
  deepEqual(shown(layout).filter((id) => id === "game" || id === "files"), ["game"]);
  equal(layout.getPanels().find((panel) => panel.id === "files")!.size, 240, "the group follows the member that stays shown");
  layout.restore({ panels: [{ id: "game", side: "left", visible: false, size: 240 }, { id: "files", side: "left", visible: true, size: 240 }] });
  deepEqual(shown(layout).filter((id) => id === "game" || id === "files"), ["files"], "a saved Files choice is kept");
});

test("default drawer visibility is not persisted as an explicit choice", () => {
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  equal(layout.getPanels().find((panel) => panel.id === "tileset")!.visible, false);
  equal(layout.isVisibilityExplicit("tileset"), false);
  const restored = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  restored.restore(layout.save());
  equal(restored.isVisibilityExplicit("tileset"), false);
});

test("explicit and legacy saved drawer choices restore", () => {
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  layout.show("tileset");
  const savedOpen = layout.save();
  deepEqual(savedOpen.visibilityExplicit, ["tileset"]);
  const restoredOpen = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  restoredOpen.restore(JSON.parse(JSON.stringify(savedOpen)));
  equal(restoredOpen.getPanels().find((panel) => panel.id === "tileset")!.visible, true);
  equal(restoredOpen.isVisibilityExplicit("tileset"), true);

  restoredOpen.hide("tileset");
  const restoredClosed = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  restoredClosed.restore(restoredOpen.save());
  equal(restoredClosed.getPanels().find((panel) => panel.id === "tileset")!.visible, false);
  equal(restoredClosed.isVisibilityExplicit("tileset"), true);

  const legacy = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  legacy.restore(JSON.parse('{"panels":[{"id":"tileset","side":"right","visible":true,"size":288}]}'));
  equal(legacy.isVisibilityExplicit("tileset"), true, "legacy visibility is an explicit saved choice");
});

test("ungrouped panels are unaffected", () => {
  const panels: PanelDefinition[] = [
    { id: "a", title: "A", side: "left", visible: true, size: 160, minSize: 128, maxSize: 480 },
    { id: "b", title: "B", side: "left", visible: true, size: 160, minSize: 128, maxSize: 480 },
  ];
  const layout = createLayoutModel(panels);
  layout.toggle("a");
  deepEqual(shown(layout), ["b"]);
  layout.resize("b", 32);
  equal(layout.getPanels().find((panel) => panel.id === "a")!.size, 160);
});

test("the bottom dock is one panel: Problems, Output, Bookmarks and History, hidden until one is shown (TOOL-13)", () => {
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  deepEqual(layout.getPanels().filter((panel) => panel.group === "panel").map((panel) => panel.title), ["Problems", "Output", "Bookmarks", "History"]);
  deepEqual(shown(layout), ["game", "tests"]);
  layout.show("output");
  layout.show("problems");
  deepEqual(shown(layout), ["game", "tests", "problems"]);
  layout.toggle("history");
  deepEqual(shown(layout), ["game", "tests", "history"]);
});
