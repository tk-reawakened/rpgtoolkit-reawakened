import { test } from "node:test";
import { equal } from "node:assert/strict";
import { editorParentOrigin } from "../src/editor-parent-origin.ts";

test("only the packaged desktop player may nominate its editor parent origin", () => {
  equal(editorParentOrigin("app://player", "app://editor"), "app://editor");
  equal(editorParentOrigin("app://player", "https://attacker.example"), "app://player");
  equal(editorParentOrigin("https://game.example", "https://attacker.example"), "https://game.example");
  equal(editorParentOrigin("https://game.example", "app://editor"), "https://game.example");
});
