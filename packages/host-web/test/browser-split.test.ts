import { deepEqual, notEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { createBrowserSplitState } from "../src/browser-split.ts";

test("browser split state allocates fresh view identities and publishes close transitions", () => {
  const split = createBrowserSplitState();
  const transitions: (string | null)[] = [];
  split.subscribe(() => transitions.push(split.getSnapshot()?.viewKey ?? null));

  const first = split.open("board-a");
  const repeated = split.open("board-a");
  notEqual(repeated.viewKey, first.viewKey);
  const second = split.open("board-b");
  equal(second.documentKey, "board-b");
  split.close();
  const reopened = split.open("board-a");

  notEqual(reopened.viewKey, first.viewKey);
  deepEqual(transitions, [first.viewKey, repeated.viewKey, second.viewKey, null, reopened.viewKey]);
});

