import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { createSessionMessageLog } from "../src/session-message-log.ts";
import { createSessionNotificationCenter } from "../src/session-notification-center.ts";

test("the notification center counts only warnings and errors, and opening it marks them read", () => {
  const log = createSessionMessageLog(() => 100);
  log.append({ text: "Project opened.", severity: "info", source: "Browser editor" });
  log.append({ text: "A file needs attention.", severity: "warning", source: "Browser editor" });
  log.append({ text: "A file could not be read.", severity: "error", source: "Browser editor" });
  const center = createSessionNotificationCenter(log);

  equal(center.getSnapshot().unreadCount, 2);
  deepEqual(center.getSnapshot().messages.map(({ text, severity }) => [text, severity]), [
    ["A file needs attention.", "warning"],
    ["A file could not be read.", "error"],
  ]);

  center.show();
  equal(center.getSnapshot().open, true);
  equal(center.getSnapshot().unreadCount, 0);
  log.append({ text: "Another problem.", severity: "error", source: "Browser editor" });
  equal(center.getSnapshot().unreadCount, 1);
  equal(center.getSnapshot().messages.length, 3);
});

test("notification and Output clears remain independent and cleared messages do not return", () => {
  const log = createSessionMessageLog(() => 100);
  log.append({ text: "First warning.", severity: "warning", source: "Browser editor" });
  const center = createSessionNotificationCenter(log);

  center.clear();
  equal(center.getSnapshot().messages.length, 0);
  equal(log.getSnapshot().length, 1);

  log.append({ text: "Second error.", severity: "error", source: "Browser editor" });
  deepEqual(center.getSnapshot().messages.map(({ text }) => text), ["Second error."]);

  log.clear();
  deepEqual(center.getSnapshot().messages.map(({ text }) => text), ["Second error."]);
  equal(log.getSnapshot().length, 0);

  log.append({ text: "Third warning.", severity: "warning", source: "Browser editor" });
  deepEqual(center.getSnapshot().messages.map(({ text }) => text), ["Second error.", "Third warning."]);
  center.clear();
  equal(center.getSnapshot().messages.length, 0);
  equal(log.getSnapshot().length, 1);
  equal(center.getSnapshot().unreadCount, 0);
});
