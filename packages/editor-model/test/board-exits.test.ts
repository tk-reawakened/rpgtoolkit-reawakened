import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import {
  boardExitArrivalPoint,
  boardExitEdit,
  parseBoardExit,
  rewriteBoardExit,
  validateBoardExit,
  type BoardDocumentSnapshot,
  type BoardExitTarget,
  type BoardExitValidation,
  type BoardExitValues,
  type ParsedBoardExit,
} from "../src/index.ts";

const tileTarget: BoardExitTarget = { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 };
const pixelTarget: BoardExitTarget = { path: "pixel.brd", coordType: 4, sizeX: 8, sizeY: 6, layers: 3 };

function parsed(source: string): ParsedBoardExit {
  const result = parseBoardExit(source);
  if (!result.ok) throw new Error(`expected a recognised exit: ${result.message}`);
  return result;
}

test("the recognised form accepts a leading #, case-insensitive send, spaces and an optional layer and semicolon", () => {
  for (const source of [
    'send("second.brd", 3, 4)',
    '#Send( "second.brd" ,3,4 , 2 ) ;',
    '\t#  send\t("second.brd",+3,-4,1);\t',
  ]) {
    const result = parseBoardExit(source);
    ok(result.ok, source);
  }
  const plain = parsed('send("second.brd", 3, 4)');
  equal(plain.destination, "second.brd");
  equal(plain.x, 3);
  equal(plain.y, 4);
  equal(plain.layer, null);
  equal(parsed('#Send( "second.brd" ,3,4 , 2 ) ;').layer, 2);
});

test("anything other than the single statement is opaque source", () => {
  for (const source of [
    'send("second.brd", 3, 4)\nsend("second.brd", 3, 4)',
    'send("second.brd", 3, 4) // comment',
    'say("hello")',
    'Send("second.brd", 3.5, 4)',
    'send(\'second.brd\', 3, 4)',
    'send("second.brd", 3, 4), end()',
    'send("second\\"quote.brd", 3, 4)',
    '',
  ]) {
    const result = parseBoardExit(source);
    equal(result.ok, false, source);
  }
});

test("a change rewrites only that argument and preserves every other character", () => {
  const source = '#  Send( "second.brd" ,003, 4 ,  2 ) ;';
  const exit = parsed(source);
  equal(rewrite(exit, { x: 5 }), '#  Send( "second.brd" ,5, 4 ,  2 ) ;');
  equal(rewrite(exit, { destination: "attic.brd" }), '#  Send( "attic.brd" ,003, 4 ,  2 ) ;');
  equal(rewrite(exit, { y: 1 }), '#  Send( "second.brd" ,003, 1 ,  2 ) ;');
  equal(rewrite(exit, { layer: 1 }), '#  Send( "second.brd" ,003, 4 ,  1 ) ;');
});

test("an omitted layer gains one argument, and removing it takes the comma with it", () => {
  const exit = parsed('send("second.brd", 3, 4 )');
  equal(rewrite(exit, { layer: 2 }), 'send("second.brd", 3, 4, 2 )');
  const withLayer = parsed('send("second.brd", 3, 4 , 2)');
  equal(rewrite(withLayer, { layer: null }), 'send("second.brd", 3, 4)');
});

test("a destination that would break the quoted string is refused, and unchanged fields return the source", () => {
  const exit = parsed('send("second.brd", 3, 4)');
  const broken = rewriteBoardExit(exit, { destination: 'bad"name.brd' });
  equal(broken.ok, false);
  equal(rewriteBoardExit(exit, {}).ok && rewrite(exit, {}), 'send("second.brd", 3, 4)');
});

test("tile coordinates are one-based and must be inside the destination's cells and layers", () => {
  equal(validateBoardExit({ destination: "second.brd", x: 1, y: 1, layer: null }, tileTarget).ok, true);
  equal(validateBoardExit({ destination: "second.brd", x: 8, y: 6, layer: 2 }, tileTarget).ok, true);
  for (const [x, y, layer] of [[0, 1, null], [9, 1, null], [1, 7, null], [1, 1, 0], [1, 1, 3]] as const) {
    const result = validateBoardExit({ destination: "second.brd", x, y, layer }, tileTarget);
    equal(result.ok, false, `${x},${y},${layer}`);
  }
});

test("pixel coordinates are zero-based board pixels from the destination's own shape", () => {
  equal(validateBoardExit({ destination: "pixel.brd", x: 0, y: 0, layer: 1 }, pixelTarget).ok, true);
  equal(validateBoardExit({ destination: "pixel.brd", x: 255, y: 191, layer: 3 }, pixelTarget).ok, true);
  equal(validateBoardExit({ destination: "pixel.brd", x: 256, y: 0, layer: 1 }, pixelTarget).ok, false);
  equal(validateBoardExit({ destination: "pixel.brd", x: 0, y: 192, layer: 1 }, pixelTarget).ok, false);
  equal(validateBoardExit({ destination: "pixel.brd", x: 0, y: 0, layer: 4 }, pixelTarget).ok, false);
});

test("an empty or non-board destination, and a non-whole position, are refused with their own reasons", () => {
  equal(reason(validateBoardExit({ destination: " ", x: 1, y: 1, layer: null }, tileTarget)), "missing-destination");
  equal(reason(validateBoardExit({ destination: "story.prg", x: 1, y: 1, layer: null }, tileTarget)), "wrong-kind");
  equal(reason(validateBoardExit({ destination: "second.brd", x: 1.5, y: 1, layer: null }, tileTarget)), "not-whole");
});

test("a picked cell becomes one-based tiles or the destination tile's own stored pixel point", () => {
  equal(boardExitArrivalPoint(tileTarget, { x: 0, y: 0 }).x, 1);
  equal(boardExitArrivalPoint(tileTarget, { x: 2, y: 3 }).y, 4);
  equal(boardExitArrivalPoint({ coordType: 4, sizeX: 8 }, { x: 0, y: 0 }).x, 16);
  equal(boardExitArrivalPoint({ coordType: 4, sizeX: 8 }, { x: 0, y: 0 }).y, 31);
});

test("the edit targets only the captured program region and refuses a stale slot", () => {
  const program = { program: 'send("second.brd", 1, 1)', graphic: "", initialVar: "", initialValue: "", finalVar: "", finalValue: "", activate: 0, activationType: 0, repeatDistance: 0, layer: 1, points: [], closed: -1, handle: "" };
  const snapshot = {
    programs: [program, { ...program, program: "other.prg" }],
  } as unknown as BoardDocumentSnapshot;
  const edit = boardExitEdit(snapshot, 0, 'send("second.brd", 2, 2)');
  ok(edit.ok);
  if (!edit.ok) return;
  equal(edit.command.type, "set-board-fields");
  equal(edit.command.fields.programs?.[1]?.program, "other.prg");
  equal(edit.command.precondition?.programs, snapshot.programs);
  equal(boardExitEdit(snapshot, 5, "send()").ok, false);
});

function rewrite(exit: ParsedBoardExit, change: Partial<BoardExitValues>): string {
  const result = rewriteBoardExit(exit, change);
  if (!result.ok) throw new Error(result.message);
  return result.text;
}

function reason(result: BoardExitValidation): string | null {
  return result.ok ? null : result.reason;
}
