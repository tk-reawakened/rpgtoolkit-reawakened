// The creator extras' rights record (draft-to-integration #4750): the installed notice and the manifest must state
// the owner's actual grant (inputs he supplied, and his own AI tooling) and the 2026-12-07 direction that all content
// the project creates is CC0. The generating account and provider terms remain background, not waived; visual review
// is still provisional.

import { test } from "node:test";
import { equal, match, doesNotMatch, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const DIRECTORY = new URL("../../../content/library/people-creatures-extras/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("pack.json", DIRECTORY), "utf8"));
const noticeBytes = readFileSync(new URL("files/Notices/people-creatures-extras.md", DIRECTORY));
const notice = noticeBytes.toString("utf8");
const QUOTE_2026_12_06 = "all that was made by me and my AI tooling. so yes CC0 is fine";
const QUOTE_2026_12_07 = "All the things we create should be CC0";

test("the installed notice and the manifest record the project's CC0 dedication and keep the provider record bounded", () => {
  const licence = manifest.licences.find((entry) => entry.id === "project-dedication");
  equal(licence.spdx, "CC0-1.0");
  equal(manifest.version, "0.2.0");
  ok(!manifest.licences.some((entry) => entry.spdx === "NOASSERTION"), "no licence is left unasserted");
  ok(manifest.sources.every((source) => source.licence === "project-dedication"), "every source uses the dedication");
  for (const [name, text] of [["notice", notice], ["manifest licence", licence.statement]]) {
    ok(text.includes(QUOTE_2026_12_06), `${name} carries the owner's 2026-12-06 words verbatim`);
    ok(text.includes(QUOTE_2026_12_07), `${name} carries the owner's 2026-12-07 direction verbatim`);
    match(text, /OpenAI/, `${name} names the generation route and provider`);
    match(text, /not waived|not waive/, `${name} does not waive the provider terms`);
    match(text, /does not identify|not identified/, `${name} records that the generating account is unidentified`);
    match(text, /does not warrant that no other rights exist/, `${name} does not claim independent clearance`);
  }
  match(notice, /Visual review is still provisional/, "visual acceptance is still withheld");
  match(notice, /did not draw these images/, "the owner is not credited with drawing the generated extras");
  doesNotMatch(notice, /not for release|not represented as cleared/i, "the rights warning is gone");
});

test("the notice shipped in the pack is the bytes the manifest records", () => {
  const entry = manifest.files.find((file) => file.path === "Notices/people-creatures-extras.md");
  equal(entry.bytes, noticeBytes.length);
  equal(entry.sha256, createHash("sha256").update(noticeBytes).digest("hex"));
});
