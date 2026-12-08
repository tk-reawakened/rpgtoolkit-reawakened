import assert from "node:assert/strict";
import { test } from "node:test";
import { isJournalDescendant } from "../journal-lineage.ts";

test("persisted edges prove lineage even when a child's append notification is absent", () => {
  const persisted = [{ id: "child", parent: "middle" }, { id: "middle", parent: "original" }, { id: "original", parent: null }];
  assert.equal(isJournalDescendant("child", "original", persisted), true);
  assert.equal(isJournalDescendant("child", "original", [{ id: "child", parent: "unrelated" }, ...persisted.slice(1)]), false);
  assert.equal(isJournalDescendant("child", "original", [{ id: "child", parent: "middle" }]), false);
  assert.equal(isJournalDescendant("child", "original", [{ id: "child", parent: "middle" }, { id: "middle", parent: "child" }]), false);
});
