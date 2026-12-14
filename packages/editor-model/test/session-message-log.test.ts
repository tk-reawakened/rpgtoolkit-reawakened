import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { createSessionMessageLog } from "../src/session-message-log.ts";

test("the session message log preserves plain messages in order and clears without project I/O", () => {
  let time = 100;
  const log = createSessionMessageLog(() => time++);
  let changes = 0;
  const unsubscribe = log.subscribe(() => { changes++; });
  log.append({ text: "Opening Main/example.gam…", severity: "info", source: "Browser editor" });
  log.append({ text: "The file could not be read.", severity: "error", source: "Browser editor" });
  deepEqual(log.getSnapshot(), [
    { time: 100, text: "Opening Main/example.gam…", severity: "info", source: "Browser editor" },
    { time: 101, text: "The file could not be read.", severity: "error", source: "Browser editor" },
  ]);
  equal(changes, 2);
  log.clear();
  equal(log.getSnapshot().length, 0);
  equal(changes, 3);
  log.clear();
  equal(changes, 3);
  unsubscribe();
});
