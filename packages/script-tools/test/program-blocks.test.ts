import { deepEqual } from "node:assert/strict";
import test from "node:test";
import { programBlocks } from "../src/index.ts";

/** #5221: the brace blocks the editor folds and pins (docs/spec/engine/rpgcode-tooling.md#tool-15-folds). */

const lines = (source: string): [number, number][] => programBlocks(source).map((block) => [block.startLine, block.endLine]);

test("a block runs from its { line to the line before a } that starts its own line", () => {
  deepEqual(lines("function f() {\n  x = 1\n}\n"), [[0, 1]]);
  deepEqual(lines("function f() {\n  x = 1 }\n"), [[0, 1]], "a } after code keeps its own line");
});

test("a { that starts its own line folds from the header line above it", () => {
  deepEqual(lines("function f()\n\n{\n  x = 1\n}\n"), [[0, 3]]);
  deepEqual(lines("{\n  x = 1\n}\n"), [[0, 1]], "with no line above, the { line is the first");
});

test("nested blocks come outer first, and one-line blocks are not reported", () => {
  deepEqual(lines("function f() {\n  if (a) { b() }\n  while (c) {\n    d()\n  }\n}\n"), [[0, 4], [2, 3]]);
  deepEqual(lines("if (a) { if (b) {\n  c()\n}}\n"), [[0, 2], [0, 1]]);
});

test("braces in comments and strings are not blocks, and unmatched braces make none", () => {
  deepEqual(lines('function f() {\n  mwin("}")\n  // }\n  /* {\n  } */\n}\n'), [[0, 4]]);
  deepEqual(lines("}\nfunction f() {\n  x = 1\n"), []);
});

test("the block records where its braces are", () => {
  deepEqual(programBlocks("f() {\r\n  x\r\n}\r\n")[0], { startLine: 0, endLine: 1, open: { line: 0, character: 4 }, close: { line: 2, character: 0 } });
});
