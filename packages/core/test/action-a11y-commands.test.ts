import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  assetKey,
  createAudioSection,
  createEmptyMainFile,
  IR_VERSION,
  restoreGameSave,
  restoreGameState,
  snapshot,
  snapshotGameSave,
  startThread,
  type InputEvent,
  type MainFileInputSettings,
  writeMainFile,
} from "../src/index.ts";
import { authoredGame, bootHost, unwrap, type Session } from "./stock-menu-rig.ts";

function bootStandalone(startup: string, inputSettings: MainFileInputSettings | null = null): Session {
  const game = authoredGame({ startup: "end()\n" });
  const files = new Map(game.files);
  const main = {
    ...createEmptyMainFile(),
    major: 2,
    minor: 9,
    startupPrg: "start.prg",
    initBoard: "start.brd",
    initChar: "hero.tem",
    useJoystick: 1,
    movementControls: 5,
    movementScanCodes: [0xcd, 0, 0xd0, 0, 0xcb, 0, 0xc8, 0],
    inputSettings,
  };
  files.set(assetKey("main.gam"), unwrap(writeMainFile(main)));
  return bootHost({
    game: { ...game, files },
    catalogue: [],
    width: 320,
    height: 240,
    startup,
  });
}

function keyEvent(code: string, name: string, char: string | null, down: boolean): InputEvent {
  return { kind: "key", code, name, char, down };
}

test("legacy key menu and action-driven menu reach identical selection while legacy queue remains untouched", () => {
  const legacyPrg = [
    "row = 0",
    "done = 0",
    "while (done == 0) {",
    "  k = wait()",
    "  if (k == \"DOWN\") { row = row + 1 }",
    "  if (k == \"ENTER\") { done = 1 }",
    "}",
    "text(1, 1, \"Selected \" + row)",
    "end()",
  ].join("\n");
  const actionPrg = [
    "row = 0",
    "done = 0",
    "actionWait(\"down\")",
    "row = row + 1",
    "while (done == 0) {",
    "  sleep(1)",
    "  if (actionPressed(\"confirm\") == 1) { done = 1 }",
    "}",
    "text(1, 1, \"Selected \" + row)",
    "end()",
  ].join("\n");

  const legacy = bootStandalone(legacyPrg);
  const actions = bootStandalone(actionPrg);

  legacy.advance(1, []);
  actions.advance(1, []);

  const downTick = actions.state().time.tick;
  const pressDown = [
    { tick: downTick, event: keyEvent("ArrowDown", "DOWN", null, true) },
    { tick: downTick + 1, event: keyEvent("ArrowDown", "DOWN", null, false) },
  ];
  legacy.advance(3, pressDown);
  actions.advance(3, pressDown);

  const confirmTick = actions.state().time.tick;
  const pressConfirm = [
    { tick: confirmTick, event: keyEvent("Enter", "ENTER", null, true) },
    { tick: confirmTick + 1, event: keyEvent("Enter", "ENTER", null, false) },
  ];
  legacy.advance(4, pressConfirm);
  actions.advance(4, pressConfirm);

  equal(legacy.state().vm.globals.row, 1);
  equal(legacy.state().vm.globals.done, 1);
  equal(actions.state().vm.globals.row, 1);
  equal(actions.state().vm.globals.done, 1);
  equal(actions.state().ui.draws[0]?.text, legacy.state().ui.draws[0]?.text);
  equal(actions.state().ui.draws[0]?.text, "Selected 1");
});

test("registerAction, rebindAction, unbindAction, resetBindings, and TRKINP persist across saves without breaking locked rules", () => {
  const inputSettings: MainFileInputSettings = {
    controllerEnabled: true,
    actions: {
      confirm: { controls: ["key:Enter", "pad:0"], locked: false },
      menu: { controls: ["key:Escape"], locked: true },
    },
  };
  const prg = [
    "badlockerr = \"\"",
    "game.on(\"error\", (e) => { badlockerr = e.detail.code })",
    "initialcontrols = actionControls(\"confirm\")",
    "lockedrebind = rebindAction(\"menu\", \"key:KeyM\")",
    "dupenginerebind = rebindAction(\"up\", \"key:ArrowDown\")",
    "unboundremove = unbindAction(\"confirm\", \"key:KeyX\")",
    "addedok = rebindAction(\"confirm\", \"key:KeyZ\")",
    "afteraddcontrols = actionControls(\"confirm\")",
    "sleep(1)",
    "sawkeyz = actionDown(\"confirm\")",
    "removedok = unbindAction(\"confirm\", \"key:Enter\")",
    "afterremovecontrols = actionControls(\"confirm\")",
    "clearBuffer()",
    "sleep(2)",
    "entertriggersconfirm = actionDown(\"confirm\")",
    "legacyenter = get()",
    "listcontrols = { length: 1 }",
    "listcontrols[\"0\"] = \"key:KeyF\"",
    "def = { label: \"Fireball\", group: \"Spells\", controls: listcontrols, locked: 0, hidden: 0 }",
    "registerAction(\"game.fireball\", def)",
    "firecontrols = actionControls(\"game.fireball\")",
    "def2 = { label: \"Fireball II\", group: \"Magic\", controls: \"key:KeyF\", locked: 0, hidden: 0 }",
    "registerAction(\"game.fireball\", def2)",
    "rebindfire = rebindAction(\"game.fireball\", \"key:KeyG\")",
    "function tryLockChange() {",
    "  setErrorHandler(:onLockErr)",
    "  defBad = { label: \"Fireball II\", group: \"Magic\", controls: \"key:KeyF\", locked: 1, hidden: 0 }",
    "  registerAction(\"game.fireball\", defBad)",
    "  return 0",
    "  :onLockErr",
    "  return 1",
    "}",
    "lockcaught = tryLockChange()",
    "end()",
  ].join("\n");

  const session = bootStandalone(prg, inputSettings);
  session.advance(1, []);
  const g0 = session.state().vm.globals;
  equal(g0.initialcontrols, "key:Enter,pad:0");
  equal(g0.lockedrebind, 0);
  equal(g0.dupenginerebind, 0);
  equal(g0.unboundremove, 0);
  equal(g0.addedok, 1);
  equal(g0.afteraddcontrols, "key:Enter,pad:0,key:KeyZ");

  const t1 = session.state().time.tick;
  session.advance(1, [{ tick: t1, event: keyEvent("KeyZ", "Z", "z", true) }]);
  session.advance(1, [{ tick: t1 + 1, event: keyEvent("KeyZ", "Z", "z", false) }]);
  equal(session.state().vm.globals.sawkeyz, 1);
  equal(session.state().vm.globals.removedok, 1);
  equal(session.state().vm.globals.afterremovecontrols, "pad:0,key:KeyZ");

  const t2 = session.state().time.tick;
  session.advance(2, [{ tick: t2, event: keyEvent("Enter", "ENTER", null, true) }]);
  session.advance(1, [{ tick: t2 + 2, event: keyEvent("Enter", "ENTER", null, false) }]);
  const gEnd = session.state().vm.globals;
  equal(gEnd.entertriggersconfirm, 0);
  equal(gEnd.legacyenter, "ENTER");
  equal(gEnd.firecontrols, "key:KeyF");
  equal(gEnd.rebindfire, 1);
  equal(gEnd.lockcaught, 1);
  equal(gEnd.badlockerr, "builtin.bad-arg");

  const saved = snapshotGameSave(session.state());
  const restored = restoreGameSave(saved, createAudioSection());
  deepEqual(restored.state.input.playerOverrides?.confirm, { added: ["key:KeyZ"], removed: ["key:Enter"] });
  deepEqual(restored.state.input.playerOverrides?.["game.fireball"], { added: ["key:KeyG"], removed: [] });

  const resetSession = bootStandalone("end()\n", inputSettings);
  if (restored.state.input.playerOverrides !== undefined) {
    resetSession.state().input.playerOverrides = restored.state.input.playerOverrides;
  }
  startThread(resetSession.state().vm, {
    ref: { kind: "inline", text: "resetBindings()\nafterreset = actionControls(\"confirm\")\nend()\n", ir: IR_VERSION },
    kind: "blocking",
    owner: "script",
  });
  resetSession.advance(1, []);
  equal(resetSession.state().input.playerOverrides, undefined);
  equal(resetSession.state().vm.globals.afterreset, "key:Enter,pad:0");
});

test("actionWait parks on input.action, survives snapshot/restore, and rejects unknown action safely", () => {
  const prg = [
    "unknownval = actionWait(\"game.missing\")",
    "def = { label: \"Dash\", group: \"Move\", controls: \"key:KeyD\", locked: 0, hidden: 0 }",
    "registerAction(\"game.dash\", def)",
    "got = actionWait(\"game.dash\")",
    "afterarrow = get()",
    "end()",
  ].join("\n");

  const session = bootStandalone(prg);
  session.advance(1, []);
  const s0 = session.state();
  equal(s0.vm.globals.unknownval, "");
  ok(s0.vm.threads.some((t) => t.status === "waiting" && t.wait?.kind === "input.action" && t.wait.action === "game.dash"));

  const midSnap = snapshot(s0);
  const restored = restoreGameState(midSnap);
  equal(restored.vm.threads.some((t) => t.wait?.kind === "input.action" && t.wait.action === "game.dash"), true);

  const t1 = session.state().time.tick;
  session.advance(2, [
    { tick: t1, event: keyEvent("ArrowUp", "UP", null, true) },
    { tick: t1 + 1, event: keyEvent("ArrowUp", "UP", null, false) },
  ]);
  equal(session.state().vm.globals.got, 0);

  const t2 = session.state().time.tick;
  session.advance(2, [
    { tick: t2, event: keyEvent("KeyD", "D", "d", true) },
    { tick: t2 + 1, event: keyEvent("KeyD", "D", "d", false) },
  ]);
  equal(session.state().vm.globals.got, "game.dash");
  equal(session.state().vm.globals.afterarrow, "UP");

  equal(session.diagnostics.filter((d) => d.includes("input.unknown-action")).length, 1);
});

test("a11yPref reads ui.preferences directly without a second store and survives save/restore", () => {
  const prg = [
    "m0 = a11yPref(\"reduceMotion\")",
    "c0 = a11yPref(\"largeCursor\")",
    "f0 = a11yPref(\"focusScale\")",
    "x0 = a11yPref(\"contrast\")",
    "u0 = a11yPref(\"nonexistent\")",
    "settings.toggle(\"reduceMotion\")",
    "settings.toggle(\"largeCursor\")",
    "settings.cycle(\"focusScale\")",
    "settings.set(\"contrast\", \"high\")",
    "m1 = a11yPref(\"reduceMotion\")",
    "c1 = a11yPref(\"largeCursor\")",
    "f1 = a11yPref(\"focusScale\")",
    "x1 = a11yPref(\"contrast\")",
    "sleep(1)",
    "m2 = a11yPref(\"reduceMotion\")",
    "end()",
  ].join("\n");

  const session = bootStandalone(prg);
  session.advance(1, []);
  const g = session.state().vm.globals;
  equal(g.m0, "off");
  equal(g.c0, "off");
  equal(g.f0, "off");
  equal(g.x0, "off");
  equal(g.u0, "unknown");
  equal(g.m1, "on");
  equal(g.c1, "on");
  equal(g.f1, "on");
  equal(g.x1, "on");

  const saved = snapshotGameSave(session.state());
  const restored = restoreGameSave(saved, createAudioSection());
  equal(restored.state.ui.preferences.reduceMotion, true);
  equal(restored.state.ui.preferences.contrast, "high");

  session.engine.applySettingsAction({ type: "set", id: "reduceMotion", value: false });
  session.advance(1, []);
  equal(session.state().vm.globals.m2, "off");
});

test("contrastRatio and a11yLabel / a11yRole / a11yAnnounce annotate tree nodes without changing pixels", () => {
  const prg = [
    "badcolorerr = \"\"",
    "game.on(\"error\", (e) => { badcolorerr = e.detail.code })",
    "bw = contrastRatio(\"#FFFFFF\", \"#000000\")",
    "same = contrastRatio(\"#336699\", \"#336699\")",
    "aa = contrastRatio(\"#595959\", \"#FFFFFF\")",
    "function checkBadColor() {",
    "  setErrorHandler(:onBad)",
    "  ignored = contrastRatio(\"red\", \"#FFFFFF\")",
    "  return 0",
    "  :onBad",
    "  return 1",
    "}",
    "badcolorcaught = checkBadColor()",
    "uiBegin(\"phone\", \"menu\", 10, 10, 200, 120)",
    "  uiItem(\"Settings\", { id: \"settings\" })",
    "uiEnd()",
    "a11yLabel(\"Phone Home\", \"surface\")",
    "a11yAnnounce(\"Phone opened\", 0)",
    "sleep(1)",
    "uiBegin(\"phone\", \"menu\", 10, 10, 200, 120)",
    "  uiItem(\"Settings\", { id: \"settings\" })",
    "uiEnd()",
    "a11yRole(\"dialog\", \"Alerts\")",
    "a11yAnnounce(\"Battery low!\", 1)",
    "sleep(1)",
    "uiBegin(\"phone\", \"menu\", 10, 10, 200, 120)",
    "  uiItem(\"Settings\", { id: \"settings\" })",
    "uiEnd()",
    "a11yRole(\"hidden\")",
    "sleep(1)",
    "end()",
  ].join("\n");

  const session = bootStandalone(prg);
  session.advance(1, []);
  const g0 = session.state().vm.globals;
  equal(g0.bw, 21);
  equal(g0.same, 1);
  ok(typeof g0.aa === "number" && g0.aa >= 4.5);
  equal(g0.badcolorcaught, 1);

  const tree0 = session.engine.accessibilityTree();
  equal(tree0.length, 1);
  equal(tree0[0]!.role, "menu");
  equal(tree0[0]!.label, "Phone Home");
  deepEqual(session.state().ui.a11yAnnouncements, [{ politeness: "polite", text: "Phone opened" }]);

  session.advance(1, []);
  const tree1 = session.engine.accessibilityTree();
  equal(tree1.length, 1);
  equal(tree1[0]!.role, "dialog");
  equal(tree1[0]!.label, "Alerts");
  deepEqual(session.state().ui.a11yAnnouncements, [{ politeness: "assertive", text: "Battery low!" }]);

  session.advance(1, []);
  equal(session.engine.accessibilityTree().length, 0);
  session.advance(1, []);
  equal(session.state().ui.a11yAnnouncements, undefined);
  equal(session.state().vm.globals.badcolorerr, "builtin.bad-arg");
});
