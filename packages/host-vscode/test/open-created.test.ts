// New Board, Program, Font and Animation write the file first and open it after, so a failed open must not read as a
// failed creation (#5332).
import { deepEqual, equal } from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { openCreated } from "../src/open-created.ts";

test("a created file that does not open is reported as saved (#5332)", async () => {
  const told: string[] = [];
  await openCreated("Prg/a.prg", async () => undefined, (message) => told.push(message));
  deepEqual(told, []);
  await openCreated("Prg/a.prg", async () => { throw new Error("The folder went away."); }, (message) => told.push(message));
  deepEqual(told, ["Prg/a.prg saved · Not opened: The folder went away."]);
});

test("every New command opens its file through openCreated (#5332)", () => {
  const src = new URL("../src/", import.meta.url);
  const text = readdirSync(src).filter((name) => name.endsWith(".ts")).map((name) => readFileSync(new URL(name, src), "utf8")).join("\n");
  equal(text.match(/await openCreated\(/g)?.length, 4, "New Board, Program, Font and Animation");
});
