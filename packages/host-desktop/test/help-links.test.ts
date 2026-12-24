import assert from "node:assert/strict";
import test from "node:test";

import { isAllowedHelpLink } from "../src/help-links.ts";

test("desktop help accepts canonical repository specification anchors", () => {
  assert.equal(
    isAllowedHelpLink("https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#E-12"),
    true,
  );
});

test("desktop help permits the named save limitation but not arbitrary issues or redirects", () => {
  const issues = "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/";
  assert.equal(isAllowedHelpLink(`${issues}2207`), true);
  assert.equal(isAllowedHelpLink(`${issues}22070`), false);
  assert.equal(isAllowedHelpLink(`${issues}2207?next=elsewhere`), false);
});

test("desktop help rejects noncanonical or unapproved destinations", () => {
  for (const value of [
    "http://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#E-12",
    "https://github.com.attacker.example/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#E-12",
    "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#",
    "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/../secret.md#E-12",
    "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md?x=1#E-12",
    "https://user@github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#E-12",
    "https://github.com:443/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#E-12",
    "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.pdf#E-12",
    "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#E 12",
  ]) assert.equal(isAllowedHelpLink(value), false, value);
  assert.equal(isAllowedHelpLink(null), false);
  assert.equal(isAllowedHelpLink("not a URL"), false);
});
