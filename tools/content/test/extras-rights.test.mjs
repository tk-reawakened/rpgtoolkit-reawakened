// The creator extras' rights record (draft-to-integration #4750): the installed notice and the manifest must state the
// owner's actual grant (inputs he supplied, and his own AI tooling) and still say the extras are provisional and not
// represented as cleared, because project AI tooling, not the owner, generated them.

import { test } from "node:test";
import { equal, match, doesNotMatch, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const DIRECTORY = new URL("../../../content/library/people-creatures-extras/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("pack.json", DIRECTORY), "utf8"));
const noticeBytes = readFileSync(new URL("files/Notices/people-creatures-extras.md", DIRECTORY));
const notice = noticeBytes.toString("utf8");
const QUOTE = "all that was made by me and my AI tooling. so yes CC0 is fine";

test("the installed notice and the manifest quote the owner's grant and keep the extras provisional", () => {
  const licence = manifest.licences.find((entry) => entry.id === "unasserted-provisional");
  equal(licence.spdx, "NOASSERTION");
  for (const [name, text] of [["notice", notice], ["manifest licence", licence.statement]]) {
    ok(text.includes(QUOTE), `${name} carries the owner's words verbatim`);
    match(text, /AI tooling/, `${name} names the generation route`);
    match(text, /not (?:represented as cleared|claimed)|Acceptance is not claimed/i, `${name} withholds acceptance`);
    doesNotMatch(text, /unresolved|NOT established/, `${name} no longer calls the owner's inputs unresolved`);
  }
  match(notice, /did not draw these images/, "the owner is not credited with drawing the generated extras");
  match(notice, /stays provisional/);
});

test("the notice shipped in the pack is the bytes the manifest records", () => {
  const entry = manifest.files.find((file) => file.path === "Notices/people-creatures-extras.md");
  equal(entry.bytes, noticeBytes.length);
  equal(entry.sha256, createHash("sha256").update(noticeBytes).digest("hex"));
});
