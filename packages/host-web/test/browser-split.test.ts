import { deepEqual, notEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { createBrowserSplitState } from "../src/browser-split.ts";

test("browser split state allocates fresh view identities and publishes close transitions", () => {
  const split = createBrowserSplitState();
  const transitions: (string | null)[] = [];
  split.subscribe(() => transitions.push(split.getSnapshot()?.viewKey ?? null));

  const first = split.open("board-a", "Game/Boards/a.brd");
  const repeated = split.open("board-a", "Game/Boards/a.brd");
  notEqual(repeated.viewKey, first.viewKey);
  const second = split.open("board-b", "Game/Boards/b.brd");
  equal(second.documentKey, "board-b");
  equal(second.documentPath, "Game/Boards/b.brd");
  split.close();
  const reopened = split.open("board-a");

  notEqual(reopened.viewKey, first.viewKey);
  deepEqual(transitions, [first.viewKey, repeated.viewKey, second.viewKey, null, reopened.viewKey]);
});

test("focus belongs to the live split view and survives replacement until the pane closes", () => {
  const split = createBrowserSplitState();
  split.open("board-a", "Game/Boards/a.brd");
  split.setFocused(true);
  equal(split.getSnapshot()?.focused, true);
  equal(split.getSnapshot()?.documentPath, "Game/Boards/a.brd");
  const replacement = split.open("board-b", "Game/Boards/b.brd");
  equal(replacement.focused, true);
  equal(replacement.documentPath, "Game/Boards/b.brd");
  split.close();
  equal(split.getSnapshot(), null);
});

