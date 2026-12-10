import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import {
  boardCodec,
  boardReferenceAttachLabel,
  boardReferenceDescriptor,
  boardReferenceEdit,
  buildNewBoard,
  createBoardDocument,
  createDocumentIdentity,
  type SetBoardFieldsCommand,
} from "../src/index.ts";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";

const PATH = "Boards/references.brd";

async function board() {
  const built = buildNewBoard({ name: "references", coordSystem: "2d", pixelCoordinates: false, width: 4, height: 3, layers: 1, backgroundImage: "", template: null });
  if (!built.ok) throw new Error(built.message);
  const host = createMemoryPlatformServices({ files: { [PATH]: built.bytes } });
  const opened = createBoardDocument(host.fs, createDocumentIdentity("memory-project", PATH), built.bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const seeded = await opened.document.apply({ type: "set-board-fields", fields: {
    programs: [{ program: "objects-link.prg", graphic: "", initialVar: "", initialValue: "", finalVar: "", finalValue: "", activate: 0, activationType: 0, repeatDistance: 0, layer: 1, points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], closed: -1, handle: "" }],
    sprites: [{ itemFile: "objects-chest.itm", activationPrg: "", multitaskPrg: "", initialVar: "", initialValue: "", finalVar: "", finalValue: "", loadingVar: "", loadingValue: "", activate: 0, activationType: 0, x: 16, y: 31, layer: 1, reserved: -1 }],
    images: [{ file: "room.tbm", left: 0, top: 0, layer: 1, drawType: 1, transparent: { r: 0, g: 0, b: 0 }, reserved: 75 }],
  } });
  if (!seeded.ok) throw new Error(seeded.rejection.message);
  return opened.document;
}

function described(role: Parameters<typeof boardReferenceDescriptor>[0], reference: string) {
  const result = boardReferenceDescriptor(role, reference);
  if (!result.ok) throw new Error(`expected a descriptor, got: ${result.message}`);
  return result;
}

function refused(role: Parameters<typeof boardReferenceDescriptor>[0], reference: string) {
  const result = boardReferenceDescriptor(role, reference);
  if (result.ok) throw new Error("expected a refusal");
  return result;
}

test("a board reference names its kind, display name and stored path", () => {
  deepEqual(described("program", "Game/Example/Programs/objects-link.prg"), {
    ok: true, role: "program", kindLabel: "Program", name: "objects-link", path: "Game/Example/Programs/objects-link.prg", extension: ".prg",
  });
  equal(described("item", "objects-chest.itm").kindLabel, "Item definition");
  equal(described("image", "room.tbm").name, "room");
  equal(described("board", "second.brd").kindLabel, "Board");
  equal(described("thread", "idle.prg").name, "idle");
});

test("a board link may name a board or a program and is labelled by its extension", () => {
  equal(described("board", "second.brd").kindLabel, "Board");
  const program = described("board", "second.prg");
  equal(program.kindLabel, "Program");
  equal(program.name, "second");
  equal(program.path, "second.prg");
  const other = refused("board", "second.txt");
  ok(other.message.includes(".brd"));
  ok(other.message.includes(".prg"));
});

test("a sprite item reference refuses character and enemy files with their own editors named", () => {
  const character = refused("item", "hero.tem");
  equal(character.reason, "wrong-kind");
  ok(character.message.includes("Characters editor"));
  const enemy = refused("item", "slime.ene");
  ok(enemy.message.includes("Enemies editor"));
  const other = refused("item", "notes.txt");
  ok(other.message.includes(".itm"));
});

test("empty and wrong-extension references are distinguished, never guessed", () => {
  equal(refused("program", "   ").reason, "empty");
  equal(refused("program", "say \"hello\"").reason, "wrong-kind");
  ok(refused("program", "say \"hello\"").message.includes(".prg"));
  ok(refused("image", "room.png").message.includes(".tbm"));
});

test("one attach edit stores only the captured placement's field and names itself in history", async () => {
  const doc = await board();
  const snapshot = doc.getSnapshot();
  const created = described("program", "Game/Example/Programs/new-link.prg");
  const edit = boardReferenceEdit(snapshot, "programs", 0, "program", created.path, boardReferenceAttachLabel(created));
  if (!edit.ok) throw new Error(edit.message);
  equal(edit.command.label, "Attach program “new-link” to the placement");
  deepEqual(edit.command.precondition, { programs: snapshot.programs });
  const applied = await doc.apply(edit.command);
  ok(applied.ok);
  equal(doc.getSnapshot().programs[0]?.program, created.path);
  equal(doc.getSnapshot().edits.at(-1)?.label, edit.command.label);
  equal(doc.getSnapshot().sprites[0]?.itemFile, "objects-chest.itm");
});

test("an attach edit refuses a slot that is gone and a field that does not belong to the family", async () => {
  const doc = await board();
  const snapshot = doc.getSnapshot();
  const missing = boardReferenceEdit(snapshot, "sprites", 4, "itemFile", "late.itm", "Attach item definition “late”");
  ok(!missing.ok);
  if (!missing.ok) ok(missing.message.includes("no longer there"));
  const wrongField = boardReferenceEdit(snapshot, "programs", 0, "itemFile", "late.itm", "Attach item definition “late”");
  ok(!wrongField.ok);
  if (!wrongField.ok) ok(wrongField.message.includes("not a programs reference"));
  ok(!boardReferenceEdit(snapshot, "sprites", 0, "itemFile", "  ", "Attach item definition “empty”").ok);
});

test("the board codec accepts a bounded named edit and refuses an empty or control-character label", () => {
  const fields = { programs: [] };
  ok(boardCodec.isCommand({ type: "set-board-fields", fields, label: "Attach a program" }));
  ok(!boardCodec.isCommand({ type: "set-board-fields", fields, label: "" }));
  ok(!boardCodec.isCommand({ type: "set-board-fields", fields, label: "line\nbreak" }));
  ok(!boardCodec.isCommand({ type: "set-board-fields", fields, label: "x".repeat(121) }));
});

test("an attach command carries the captured slots so a changed board refuses it", async () => {
  const doc = await board();
  const snapshot = doc.getSnapshot();
  const edit = boardReferenceEdit(snapshot, "sprites", 0, "itemFile", "new-chest.itm", "Attach item definition “new-chest”");
  if (!edit.ok) throw new Error(edit.message);
  const moved = await doc.apply({ type: "set-board-fields", fields: { sprites: [{ ...snapshot.sprites[0]!, x: 48 }] } });
  ok(moved.ok);
  ok(!(await doc.apply(edit.command as SetBoardFieldsCommand)).ok);
  equal(doc.getSnapshot().sprites[0]?.itemFile, "objects-chest.itm");
});
