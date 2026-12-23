// Story 11.4 in VS Code, desktop and browser builds: the real custom editor provider and webview bridge, with VS Code's
// own parts (Explorer's open, the pick list, the modal questions, the Game view's file list) played by the fake
// workbench. One project is navigated from Explorer and from Game into one custom document, a linked visit returns to its
// origin, and an outside asset is copied into its reserved folder. VS Code owns tabs, panels and the file tree, so none of
// them is rebuilt here.
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { listGame } from "@tk-reawakened/editor-model";
import { canVisitPath, isEditorHostRequest } from "@tk-reawakened/host-vscode/testing";
import type { NavigationHost } from "../conformance/vscode-host.ts";
import type { Act } from "../conformance/view.ts";

const gam = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
const board = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor4.brd", import.meta.url)));
const FILES = {
  "Boards/village.brd": board,
  "Boards/caves/mine.brd": board,
  "Misc/readme.txt": new Uint8Array([2]),
  "Bitmap/old.png": new Uint8Array([4]),
};
// A real WAV header under another logical name, and a plain WAV: the picker and a visit treat them by different rules.
const AUDIO_FILES = {
  ...FILES,
  "Media/battle.mp3": new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69]),
  "Media/tone.WAV": new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69]),
  "Media/tagged.mp3": new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0, 0, 0]),
};

let act: Act;
let make: (desktop: boolean, files?: Record<string, Uint8Array>) => NavigationHost;

before(async () => {
  GlobalRegistrator.register();
  const { act: preactAct } = await import("preact/test-utils");
  let queue: Promise<void> = Promise.resolve();
  act = (callback) => {
    const run = queue.then(() => preactAct(callback));
    queue = run.catch(() => undefined);
    return run;
  };
  const { createVscodeNavigationHost } = await import("../conformance/vscode-host.ts");
  make = (desktop, files = FILES) => createVscodeNavigationHost(desktop, gam, files, act);
});

after(() => GlobalRegistrator.unregister());

for (const [name, desktop] of [["VS Code desktop", true], ["VS Code for the Web", false]] as const) {
  describe(`navigation: ${name}`, () => {
    test("a document opened from Explorer and from the Game view is one custom document", async () => {
      const host = make(desktop);
      const viaExplorer = await host.open("Boards/village.brd");
      equal(host.modelsOpen(), 1);
      const game = await listGame(host.fileSystem(), { projectFolder: "" });
      deepEqual(game.groups.map((group) => group.label), ["Boards", "Animations", "Pictures"]);
      const village = game.groups[0]!.files.find((file) => file.path === "Boards/village.brd");
      ok(village?.openable);
      equal(game.groups[1]!.files[0]?.openable, false, "the readme has no editor: the Game view says so and does nothing");
      // The Game view's file runs `vscode.open`: the workbench asks the provider for the same URI's document.
      const viaGame = await host.open(village.path);
      equal(viaGame.path, viaExplorer.path);
      equal(host.modelsOpen(), 1, "two routes, one model");
      deepEqual(host.openPaths(), ["Boards/village.brd"]);
    });

    test("a linked visit opens the target, returns to the origin, and says so when the origin had to be opened again", async () => {
      const host = make(desktop);
      const origin = await host.open("Boards/village.brd");
      const visited = await origin.remote().visit("boards/CAVES/mine.brd");
      deepEqual(visited, { ok: true, path: "Boards/caves/mine.brd" }, "the link is matched without regard to A-Z case and the stored spelling is used");
      await host.settle();
      deepEqual(host.openPaths(), ["Boards/village.brd", "Boards/caves/mine.brd"]);
      deepEqual(host.script.opened, ["Boards/caves/mine.brd"], "the provider asked the workbench to open the target, never opened a model itself");

      const back = await origin.remote().returnFromVisit();
      deepEqual(back, { ok: true, path: "Boards/village.brd", message: null });
      deepEqual(host.script.opened.at(-1), "Boards/village.brd");

      await origin.remote().visit("Boards/caves/mine.brd");
      await origin.close();
      await host.settle();
      deepEqual(host.openPaths(), ["Boards/caves/mine.brd"], "the origin was closed during the visit");
      const target = await host.open("Boards/caves/mine.brd");
      const reopened = await target.remote().returnFromVisit();
      ok(reopened.ok, JSON.stringify(reopened));
      match(reopened.message ?? "", /opened again from its file/);
      deepEqual([...host.openPaths()].sort(), ["Boards/caves/mine.brd", "Boards/village.brd"]);
      const none = await target.remote().returnFromVisit();
      deepEqual(none, { ok: false, message: "There is no visit to return from." });
    });

    test("a visit to a missing file, or to a file with no editor, is refused and records nothing", async () => {
      const host = make(desktop);
      const origin = await host.open("Boards/village.brd");
      const missing = await origin.remote().visit("Boards/nowhere.brd");
      ok(!missing.ok);
      match(missing.message, /is not in the project/);
      const noEditor = await origin.remote().visit("Misc/readme.txt");
      ok(!noEditor.ok);
      deepEqual(host.script.opened, [], "nothing was opened");
      deepEqual(await origin.remote().returnFromVisit(), { ok: false, message: "There is no visit to return from." }, "and no visit was recorded");
    });

    test("an editor-open failure during a pending return does not leave another visit", async () => {
      const host = make(desktop);
      const origin = await host.open("Boards/village.brd");
      const target = await host.open("Boards/caves/mine.brd");
      deepEqual(await origin.remote().visit("Boards/caves/mine.brd"), { ok: true, path: "Boards/caves/mine.brd" });
      await origin.close();
      await host.settle();

      const hold = host.script.deferNextOpen();
      const returning = target.remote().returnFromVisit();
      try {
        await hold.whenStarted;
        host.script.openFailure = "the editor could not be opened";
        const failed = await target.remote().visit("Boards/village.brd");
        deepEqual(failed, { ok: false, message: "Boards/village.brd could not be opened: the editor could not be opened" });
        hold.release();
        const returned = await returning;
        deepEqual(returned, { ok: true, path: "Boards/village.brd", message: "Boards/village.brd had been closed, so it was opened again from its file. Edits that were not saved before it closed are not in it." });
        deepEqual(await target.remote().returnFromVisit(), { ok: false, message: "There is no visit to return from." });
      } finally {
        hold.release();
      }
    });

    test("a return refused while its origin is still being saved can be tried again, and a deleted origin is given up (#5167)", async () => {
      const host = make(desktop);
      const GAME = "Main/example.gam";
      const origin = await host.open(GAME);
      const target = await host.open("Boards/village.brd");
      deepEqual(await origin.remote().visit("Boards/village.brd"), { ok: true, path: "Boards/village.brd" });
      await origin.type("Saved while closing");
      const held = host.holdNextWrite();
      const saving = origin.save();
      try {
        await held.started;
        await origin.close();
        host.script.openFailure = "the editor is still closing";
        deepEqual(await target.remote().returnFromVisit(), { ok: false, message: `${GAME} could not be returned to (the editor is still closing). Nothing was changed; you can try again. To stop returning there, run “Forget return”.` });
      } finally {
        held.release();
      }
      await saving;
      await host.settle();
      const returned = await target.remote().returnFromVisit();
      ok(returned.ok, JSON.stringify(returned));
      equal(returned.path, GAME, "the same origin, not another document");

      const again = await host.open(GAME);
      await again.remote().visit("Boards/village.brd");
      await again.close();
      await host.settle();
      await host.writeOutside(GAME, null);
      const before = [...host.openPaths()];
      const lost = await target.remote().returnFromVisit();
      ok(!lost.ok);
      match(lost.message, /could not be returned to .*Nothing was changed\.$/);
      deepEqual([...host.openPaths()], before, "no other document is opened");
      equal(await host.disk(GAME), null, "the deleted file is not made again");
      deepEqual(await target.remote().returnFromVisit(), { ok: false, message: "There is no visit to return from." });
    });

    test("a return into an editor that is not the toolkit's says so, and the visit can be forgotten (#5354)", async () => {
      const host = make(desktop);
      const origin = await host.open("Boards/village.brd");
      const target = await host.open("Boards/caves/mine.brd");
      equal(host.forgetReturn(target.path), "No linked visit");
      await origin.remote().visit(target.path);
      await origin.close();
      await host.settle();
      host.script.openElsewhere = true;
      const refused = await target.remote().returnFromVisit();
      ok(!refused.ok);
      match(refused.message, /^Boards\/village\.brd could not be returned to \(it did not open in an RPG Toolkit editor\)\. Nothing was changed; you can try again\. To stop returning there, run “Forget return”\.$/);

      const hold = host.script.deferNextOpen();
      const returning = target.remote().returnFromVisit();
      try {
        await hold.whenStarted;
        equal(host.forgetReturn(target.path), "Return in progress");
        host.script.openFailure = null;
      } finally {
        hold.release();
      }
      ok((await returning).ok, "forgetting did not take the visit from a return under way");

      const again = await host.open("Boards/village.brd");
      await again.remote().visit(target.path);
      const opened = host.script.opened.length;
      equal(host.forgetReturn(target.path), "Return forgotten · Boards/village.brd");
      equal(host.script.opened.length, opened, "forgetting opens nothing");
      deepEqual(await target.remote().returnFromVisit(), { ok: false, message: "There is no visit to return from." });
    });

    test("an origin missing from one listing only, while a save replaces it, is not given up (#5354)", async () => {
      const host = make(desktop);
      const origin = await host.open("Boards/village.brd");
      const target = await host.open("Boards/caves/mine.brd");
      await origin.remote().visit(target.path);
      await origin.close();
      await host.settle();
      const listed = host.hideOnce("Boards/village.brd");
      host.script.openFailure = "the editor is still closing";
      const refused = await target.remote().returnFromVisit();
      ok(!refused.ok);
      match(refused.message, /you can try again/);
      equal(listed(), true, "one listing left the file out");
      ok((await target.remote().returnFromVisit()).ok, "the visit is still there");
    });

    test("an outside asset is copied into its reserved folder only after the user agrees; dismissing the list changes nothing", async () => {
      const host = make(desktop);
      const tab = await host.open("Boards/village.brd");
      ok(host.capabilities.has("pickFile"));

      host.script.picks.push(undefined);
      deepEqual(await tab.remote().pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" }), { chosen: false });
      deepEqual(host.script.pickLists[0]?.labels, ["old.png", "Choose a file from outside the project…"], "the list is the folder's files, then the way in from outside");

      host.script.picks.push("outside");
      host.script.files.push({ name: "hero.png", bytes: new Uint8Array([7, 7]) });
      host.script.answers.push("cancel");
      host.script.picks.push(undefined);
      deepEqual(await tab.remote().pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" }), { chosen: false });
      equal(await host.disk("Bitmap/hero.png"), null, "cancelling the copy writes nothing");

      host.script.picks.push("outside");
      host.script.files.push({ name: "hero.png", bytes: new Uint8Array([7, 7]) });
      host.script.answers.push("copy");
      deepEqual(await tab.remote().pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" }), { chosen: true, reference: "hero.png", layout: { projectFolder: "" } });
      deepEqual(await host.disk("Bitmap/hero.png"), new Uint8Array([7, 7]));
      match(host.script.asked.at(-1) ?? "", /Copy hero\.png into Bitmap/);

      host.script.picks.push("file:old.png");
      host.script.answers.push("use");
      deepEqual(await tab.remote().pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" }), { chosen: true, reference: "old.png", layout: { projectFolder: "" } });
      deepEqual(await host.disk("Bitmap/old.png"), new Uint8Array([4]), "choosing a file already in the folder writes nothing");
    });

    test("an audio pick also lists a header-valid WAV under another name, and the host says which links it can open (#3516, #3517)", async () => {
      const host = make(desktop, AUDIO_FILES);
      const tab = await host.open("Boards/village.brd");
      host.script.picks.push(undefined);
      await tab.remote().pickAsset({ kind: "media", extensions: [".wav", ".mid", ".midi"], field: "the battle music" });
      deepEqual(host.script.pickLists.at(-1)?.labels, ["tone.WAV", "Choose a file from outside the project…"], "by extension alone, the mislabelled WAV is hidden");
      host.script.picks.push(undefined);
      await tab.remote().pickAsset({ kind: "media", extensions: [".wav", ".mid", ".midi"], content: "audio", field: "the battle music" });
      deepEqual(host.script.pickLists.at(-1)?.labels, ["battle.mp3", "tone.WAV", "Choose a file from outside the project…"], "its header makes it a choice; bytes that are not audio stay out");
      host.script.picks.push("file:battle.mp3");
      host.script.answers.push("use");
      deepEqual(await tab.remote().pickAsset({ kind: "media", extensions: [".wav", ".mid", ".midi"], content: "audio", field: "the battle music" }), { chosen: true, reference: "battle.mp3", layout: { projectFolder: "" } });

      // What the webview offers as Open is what a visit really does: the host hands the file to VS Code's own `vscode.open`
      // (`script.opened`; this fake only models documents the extension provides, so what VS Code then shows for a picture or a
      // sound is VS Code's behaviour (its media preview does not register MIDI) and is not asserted), and refuses a file it would not hand over.
      const origin = await host.open("Boards/village.brd");
      for (const path of ["Bitmap/old.png", "Media/tone.WAV", "Boards/caves/mine.brd"]) {
        ok(canVisitPath(path), `${path} is offered`);
        host.script.opened.length = 0;
        await origin.remote().visit(path);
        deepEqual(host.script.opened, [path], `${path} is handed to VS Code to open`);
      }
      for (const path of ["Media/battle.mp3", "Misc/readme.txt"]) {
        equal(canVisitPath(path), false, `${path} is not offered`);
        host.script.opened.length = 0;
        const refused = await origin.remote().visit(path);
        ok(!refused.ok, `${path} has no editor to open`);
        deepEqual(host.script.opened, [], `${path} is never handed to VS Code`);
      }
    });

    test("a webview cannot ask for an asset kind, a path or a shape the host did not offer", () => {
      const good = { type: "pick-asset", requestId: "r", request: { kind: "bitmaps", extensions: [".png"], field: "a picture" } };
      ok(isEditorHostRequest(good));
      ok(isEditorHostRequest({ ...good, request: { kind: "media", extensions: [".wav"], content: "audio", field: "music" } }));
      for (const request of [
        { kind: "../etc", extensions: [], field: "x" },
        { kind: "constructor", extensions: [], field: "x" },
        { kind: "bitmaps", extensions: "png", field: "x" },
        { kind: "bitmaps", extensions: [1], field: "x" },
        { kind: "bitmaps", extensions: [], field: "" },
        { kind: "media", extensions: [], content: "video", field: "x" },
        { kind: "media", extensions: [], content: 1, field: "x" },
        null,
      ]) {
        equal(isEditorHostRequest({ ...good, request }), false, JSON.stringify(request));
      }
      equal(isEditorHostRequest({ type: "visit", requestId: "r", path: "" }), false);
      equal(isEditorHostRequest({ type: "visit", requestId: "r" }), false);
      ok(isEditorHostRequest({ type: "visit", requestId: "r", path: "Boards/a.brd" }));
      ok(isEditorHostRequest({ type: "return-visit", requestId: "r" }));
    });
  });
}
