import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  advanceFx,
  applyFxEffect,
  assetKey,
  CATALOGUE_PLUGIN,
  createAudioSection,
  createEmptyMainFile,
  createGameState,
  createSettingsOwnerPort,
  createUiPreferences,
  DEFAULT_UI_PREFERENCES,
  evaluateSettingsAction,
  hashGameState,
  rasterize,
  restoreGameSave,
  snapshotGameSave,
  type EffectRecord,
  type PluginDefinition,
  type RasterSurfaces,
  type SurfaceId,
  writeMainFile,
} from "../src/index.ts";
import { resetUiForProgramStart } from "../src/save/sections/ui.ts";
import { authoredGame, boot, bootHost, drawn, press, unwrap } from "./stock-menu-rig.ts";

function fxEffect(name: string, args: readonly (string | number | boolean | null)[]): EffectRecord {
  return {
    name,
    kind: "state-write",
    args: [...args],
    out: {},
    result: null,
    patch: { section: "fx", path: [], op: "merge", value: null },
    wait: null,
    request: null,
    seq: 1,
    tick: 0,
    thread: 1,
  };
}

test("pure Settings model and action owner validate atomically and sync musicVolume", () => {
  const state = createGameState({ seed: 1 });
  const observedVolumes: number[] = [];
  const port = createSettingsOwnerPort(state, (volume) => observedVolumes.push(volume));

  const initial = port.read();
  deepEqual(initial.preferences, DEFAULT_UI_PREFERENCES);
  deepEqual(
    initial.entries.map((entry) => [entry.id, entry.kind, entry.displayValue]),
    [
      ["reduceMotion", "toggle", "Off"],
      ["musicVolume", "range", "100%"],
      ["largeCursor", "toggle", "Off"],
      ["focusScale", "choice", "1x"],
      ["contrast", "choice", "Default"],
    ],
  );

  const toggled = port.toggle("reduceMotion");
  equal(toggled.ok, true);
  equal(toggled.value, true);
  equal(toggled.displayValue, "On");
  equal(state.ui.preferences.reduceMotion, true);

  const adjusted = port.adjust("musicVolume", -35);
  equal(adjusted.ok, true);
  equal(adjusted.value, 65);
  equal(adjusted.displayValue, "65%");
  deepEqual(observedVolumes, [65]);

  const clamped = port.adjust("musicVolume", -200);
  equal(clamped.ok, true);
  equal(clamped.value, 0);
  deepEqual(observedVolumes, [65, 0]);

  const cycledVolume = port.cycle("musicVolume", -1);
  equal(cycledVolume.ok, true);
  equal(cycledVolume.value, 100, "cycling down from 0 wraps musicVolume to 100");
  deepEqual(observedVolumes, [65, 0, 100]);

  const cycledScale = port.cycle("focusScale");
  equal(cycledScale.value, "1.5x");
  equal(port.cycle("focusScale").value, "2x");
  equal(port.cycle("focusScale").value, "1x");

  const setContrast = port.set("contrast", "high");
  equal(setContrast.ok, true);
  equal(setContrast.displayValue, "High");

  // Invalid actions refuse atomically without changing state or firing volume callback.
  const before = JSON.stringify(state.ui.preferences);
  const badId = evaluateSettingsAction(state.ui.preferences, { type: "toggle", id: "unknown" });
  equal(badId.result.ok, false);
  equal(badId.result.error?.path, "settings.action.id");

  const badType = port.toggle("musicVolume");
  equal(badType.ok, false);
  equal(badType.error?.path, "settings.action.type");

  const badRange = port.set("musicVolume", 101);
  equal(badRange.ok, false);
  equal(badRange.error?.path, "settings.action.value");

  const badChoice = port.set("focusScale", "3x" as never);
  equal(badChoice.ok, false);
  equal(badChoice.error?.path, "settings.action.value");
  equal(JSON.stringify(state.ui.preferences), before);
  deepEqual(observedVolumes, [65, 0, 100]);

  // Reset single and reset all.
  const resetContrast = port.reset("contrast");
  equal(resetContrast.ok, true);
  equal(resetContrast.value, "default");
  equal(state.ui.preferences.reduceMotion, true);

  port.set("musicVolume", 40);
  const resetAll = port.reset();
  equal(resetAll.ok, true);
  deepEqual(state.ui.preferences, createUiPreferences());
  deepEqual(observedVolumes, [65, 0, 100, 40, 100]);
});

test("standalone authored script and authored menu provider share one ui preference owner without stock_menu", () => {
  const startup = [
    "initialentries = settings.entries.length",
    "initialmotion = settings.reducemotion",
    "r1 = settings.toggle(\"reduceMotion\")",
    "aftertoggle = settings.reducemotion",
    "r2 = settings.adjust(\"musicVolume\", -30)",
    "r3 = settings.cycle(\"contrast\", 1)",
    "function tryWrite() {",
    "  setErrorHandler(:readonly)",
    "  settings.reducemotion = 0",
    "  wrote = 1",
    "  return 0",
    "  :readonly",
    "  wrote = 0",
    "  return 0",
    "}",
    "tryWrite()",
    "mainmenu()",
    "finalmotion = settings.reducemotion",
    "finalvolume = settings.musicvolume",
    "finalcontrast = settings.contrast",
  ].join("\n");

  const authoredMenuPlugin: PluginDefinition = {
    id: "authored_phone",
    version: "1.0.0",
    commands: [],
    menuProviders: {
      main(input) {
        if (input.event.type === "enter") {
          // Reads the exact changes made by the standalone title script and applies its own change without stock_menu.
          const before = input.context.settings.read();
          if (before.preferences.reduceMotion !== true || before.preferences.musicVolume !== 70) {
            throw new Error(`expected shared preferences, got ${JSON.stringify(before.preferences)}`);
          }
          const scaleResult = input.context.settings.set("focusScale", "2x");
          if (!scaleResult.ok || scaleResult.value !== "2x") {
            throw new Error("expected focusScale set to succeed");
          }
          input.context.settings.adjust("musicVolume", -20);
          return { kind: "complete" };
        }
        return { kind: "complete" };
      },
    },
  };

  const game = authoredGame({ startup: "" });
  game.files.set(
    assetKey("main.gam"),
    unwrap(writeMainFile({
      ...createEmptyMainFile(),
      major: 2,
      minor: 9,
      startupPrg: "start.prg",
      initBoard: "start.brd",
      initChar: "hero.tem",
      packagePlugins: ["authored_phone"],
    })),
  );

  const session = bootHost({
    game,
    catalogue: [{
      name: "authored_phone",
      version: "1.0.0",
      namespace: "authored_phone",
      requests: [],
      definition: authoredMenuPlugin,
    }],
    width: 640,
    height: 480,
    startup,
  });

  const doneState = session.pump((state) => state.vm.globals.finalcontrast === "high");

  equal(doneState.vm.globals.initialentries, 5);
  equal(doneState.vm.globals.initialmotion, 0);
  equal(doneState.vm.globals.aftertoggle, 1);
  equal(doneState.vm.globals.wrote, 0);
  ok(session.diagnostics.some((entry) => entry.includes("object.read-only") || entry.includes("read-only")), session.diagnostics.join("; "));
  equal(doneState.vm.globals.finalmotion, 1);
  equal(doneState.vm.globals.finalvolume, 50);
  equal(doneState.vm.globals.finalcontrast, "high");

  const musicTrack = doneState.audio.settings.trackVolumes.find((entry) => entry.name === "music");
  equal(musicTrack?.volume, 50, "musicVolume changes sync to the music audio track");
  ok(session.cues.some((cue) => cue.kind === "media.volume" && cue.track === "music" && cue.volume === 70));
  ok(session.cues.some((cue) => cue.kind === "media.volume" && cue.track === "music" && cue.volume === 50));

  deepEqual(session.engine.settings().preferences, {
    reduceMotion: true,
    musicVolume: 50,
    largeCursor: false,
    focusScale: "2x",
    contrast: "high",
  });
});

test("large cursor accents the focus outline without covering an authored button icon", () => {
  const session = boot({
    width: 160,
    height: 48,
    startup: [
      "colorrgb(40, 117, 201)",
      "fillrect(25, 17, 30, 27)",
      "while (1) {",
      '  uiBegin("menu", "menu", 20, 10, 120, 24)',
      '  uiItem("Open", { id: "open", bounds: { x: 20, y: 10, w: 120, h: 24 } })',
      "  uiEnd()",
      "  delay(0.016)",
      "}",
    ].join("\n"),
  });
  session.pump((state) => state.ui.actionSurfaces[0]?.selection === 0);
  const surfaces = new Map() as RasterSurfaces;
  surfaces.get = (surface: SurfaceId, revision: number = 0) => session.engine.surfacePixels(surface, revision) ?? undefined;
  const render = () => {
    const frame = rasterize(session.engine.drawList(), new Map(), surfaces);
    equal(frame.error, null);
    return (x: number, y: number) => {
      const offset = (y * frame.width + x) * 4;
      return [...frame.rgba.subarray(offset, offset + 4)];
    };
  };
  const ordinary = render();
  equal(session.engine.applySettingsAction({ type: "toggle", id: "largeCursor" }).ok, true);
  const large = render();
  for (let y = 17; y <= 27; y += 1) {
    for (let x = 25; x <= 30; x += 1) {
      deepEqual(ordinary(x, y), [40, 117, 201, 255], `authored icon at (${x},${y})`);
      deepEqual(large(x, y), ordinary(x, y), `large cursor covers authored icon at (${x},${y})`);
    }
  }
  deepEqual(ordinary(20, 22), [255, 255, 255, 255]);
  deepEqual(large(20, 22), [255, 216, 77, 255]);
  deepEqual(large(80, 10), ordinary(80, 10), "only the left bracket is accented");
});

test("stock_menu Settings screen reads and mutates the same ui preference owner and persists across program start and save/load", () => {
  const session = boot({ width: 640, height: 480, startup: "mainmenu()\n" });
  session.pump((state) => state.menu.screens.length === 1);

  // Navigate to Settings (row 5 via UP, UP) and open it.
  for (const key of ["UP", "UP", "ENTER"]) {
    press(session, key);
  }
  const settingsTexts = drawn(session).texts;
  deepEqual(settingsTexts, [
    "Settings",
    "Reduce Motion",
    "Off",
    "Music Volume",
    "100%",
    "Large Cursor",
    "Off",
    "Focus Scale",
    "1x",
    "Contrast",
    "Default",
    "Reset to Defaults",
  ]);

  // Toggle Reduce Motion -> On, step Music Volume -> 90%, cycle Focus Scale -> 1.5x.
  press(session, "ENTER");
  equal(session.engine.settings().preferences.reduceMotion, true);
  press(session, "DOWN");
  press(session, "LEFT");
  equal(session.engine.settings().preferences.musicVolume, 90);
  press(session, "DOWN");
  press(session, "DOWN");
  press(session, "ENTER");
  equal(session.engine.settings().preferences.focusScale, "1.5x");

  // Engine API mutation shows immediately in stock_menu on cancel/reopen, and reset works.
  session.engine.applySettingsAction({ type: "set", id: "contrast", value: "high" });
  press(session, "ESC");
  equal(session.state().menu.screens[0]?.selection, 5, "closing Settings restores selection on main menu");
  press(session, "ENTER");
  ok(drawn(session).texts.includes("High"));

  // Persist across program start and canonical save/restore.
  const state = session.state();
  const saved = snapshotGameSave(state);
  resetUiForProgramStart(state.ui, () => {});
  deepEqual(state.ui.preferences, {
    reduceMotion: true,
    musicVolume: 90,
    largeCursor: false,
    focusScale: "1.5x",
    contrast: "high",
  }, "program transitions do not reset player preferences");

  const restored = restoreGameSave(saved, createAudioSection());
  deepEqual(restored.state.ui.preferences, state.ui.preferences);
  equal(hashGameState(restored.state), hashGameState(restoreGameSave(saved, createAudioSection()).state));

  // Reset to Defaults in stock_menu (row 5 via UP) resets the shared owner.
  for (const key of ["UP", "ENTER"]) {
    press(session, key);
  }
  deepEqual(session.engine.settings().preferences, DEFAULT_UI_PREFERENCES);
});

test("reduceMotion shortens Fade, Wipe, Zoom and Earthquake effects to one tick without camera shake", () => {
  const normal = createGameState({ seed: 2 });
  applyFxEffect(normal, fxEffect("fade", [0]));
  applyFxEffect(normal, fxEffect("zoom", [25]));
  applyFxEffect(normal, fxEffect("earthquake", [4]));
  advanceFx(normal);
  ok(normal.fx.fade !== null && normal.fx.fade.elapsedTicks === 1);
  ok(normal.fx.zoom !== null);
  ok(normal.camera.shake !== null);

  const reduced = createGameState({ seed: 2 });
  reduced.ui.preferences = { ...createUiPreferences(), reduceMotion: true };
  applyFxEffect(reduced, fxEffect("fade", [0]));
  applyFxEffect(reduced, fxEffect("wipe", ["wipe.png", 1, 4]));
  applyFxEffect(reduced, fxEffect("zoom", [25]));
  applyFxEffect(reduced, fxEffect("earthquake", [4]));

  equal(reduced.fx.fade?.elapsedTicks, reduced.fx.fade?.totalTicks, "fade completes in one frame");
  equal(reduced.fx.wipe?.progress, reduced.fx.wipe?.total, "wipe completes in one frame");
  equal(reduced.fx.zoomPercent, 25, "zoom applies target immediately");
  equal(reduced.fx.zoom, null);
  equal(reduced.fx.earthquake, null);
  equal(reduced.camera.shake, null, "earthquake produces no shake displacement under reduceMotion");

  advanceFx(reduced);
  equal(reduced.fx.fade, null, "fade clears cleanly on the next tick");
});

test("a11yPref from 34.5 is read-only and introduces no second preference store", () => {
  const commandNames = new Set(CATALOGUE_PLUGIN.commands.map((command) => command.name));
  equal(commandNames.has("a11ypref"), true, "34.5 / #1102 exposes read-only a11yPref");
  equal(commandNames.has("seta11ypref"), false, "no second preference setter exists outside shared settings");
});
