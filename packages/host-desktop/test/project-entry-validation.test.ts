import assert from "node:assert/strict";
import test from "node:test";

import { ProjectEntryValidation } from "../src/project-entry-validation.ts";

test("starting a new verification removes the prior activation authority until it completes", () => {
  const validation = new ProjectEntryValidation();
  const first = validation.begin();
  assert.equal(validation.publish(first, "/game/Main/game.gam", "old-digest"), true);
  assert.equal(validation.current()?.digest, "old-digest");

  const second = validation.begin();

  assert.equal(validation.current(), null);
  assert.equal(validation.publish(first, "/game/Main/game.gam", "old-digest"), false);
  assert.equal(validation.publish(second, "/game/Main/game.gam", "new-digest"), true);
  assert.equal(validation.matches("/game/Main/game.gam", "new-digest", second), true);
});

test("a delayed old activation cannot invalidate a newer verification", () => {
  const validation = new ProjectEntryValidation();
  const oldGeneration = validation.begin();
  assert.equal(validation.publish(oldGeneration, "/game/Main/game.gam", "same-digest"), true);
  const newGeneration = validation.begin();
  assert.equal(validation.publish(newGeneration, "/game/Main/game.gam", "same-digest"), true);

  assert.equal(validation.invalidate("/game/Main/game.gam", "same-digest", oldGeneration), false);
  assert.equal(validation.matches("/game/Main/game.gam", "same-digest", newGeneration), true);
});
