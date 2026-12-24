import assert from "node:assert/strict";
import test from "node:test";

import { isAllowedSpecLink } from "../src/help-links.ts";

test("desktop help accepts canonical repository specification anchors", () => {
  assert.equal(
    isAllowedSpecLink("https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#E-12"),
    true,
  );
});

test("desktop help rejects noncanonical or non-spec destinations", () => {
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
  ]) assert.equal(isAllowedSpecLink(value), false, value);
  assert.equal(isAllowedSpecLink(null), false);
  assert.equal(isAllowedSpecLink("not a URL"), false);
});
